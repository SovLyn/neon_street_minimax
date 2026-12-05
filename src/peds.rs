//! Pedestrians: sidewalk walkers with umbrellas, crosswalk state machine.
//!
//! Owned by the pedestrian agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.
//!
//! Model
//! -----
//! * Every pedestrian walks on a *walk line*: the long axis of one of the
//!   layout sidewalks, at a fixed lateral offset.  When it reaches the end of
//!   the line it wraps around to the other end (despawn / respawn), so the
//!   population stays stable and nobody ever leaves the block.
//! * The roadway is only reachable through a crosswalk.  A pedestrian that
//!   wants to cross turns into the zebra, waits *on the sidewalk* until the
//!   conflicting traffic light is red (and stays red long enough for the
//!   crossing), then walks straight across without ever stopping.
//! * `crosswalk_counts()` is recomputed from the actual positions every
//!   single step, so the traffic module always knows exactly who is standing
//!   on a zebra.  This is what makes the cars yield - and it is the reason
//!   why a pedestrian may never linger inside a crosswalk rectangle.
//!
//! Anti deadlock
//! -------------
//! The traffic module stops for every crosswalk that reports a pedestrian.
//! A pedestrian may therefore only *enter* a crosswalk when the conflicting
//! traffic axis is red **and** stays red long enough to walk across
//! (`time_to_green > crossing time + margin`).  Once the pedestrian is on
//! the zebra it never stops: it hurries across and leaves the rectangle
//! before the conflicting light turns green.

use crate::consts::*;
use crate::layout::{Layout, Rect};
use crate::rng::Rng;
use crate::traffic::Traffic;
use crate::weather::EnvState;

// ---------------------------------------------------------------------------
// tuning constants
// ---------------------------------------------------------------------------

/// Largest accepted time step (mirrors `World::MAX_DT`).
const MAX_STEP: f32 = 0.1;

/// Slowest / fastest walking speed (m/s).
const SPEED_MIN: f32 = 1.1;
const SPEED_MAX: f32 = 1.6;

/// A pedestrian on a zebra never walks slower than this (m/s).
const CROSS_SPEED_FLOOR: f32 = 1.45;

/// Height multiplier range.
const SCALE_MIN: f32 = 0.9;
const SCALE_MAX: f32 = 1.15;

/// Distance (m) a pedestrian keeps from a crosswalk edge while waiting.
const EDGE: f32 = 0.16;

/// How far inside a zebra the crossing line is placed (m).
const CROSS_INSET: f32 = 0.34;

/// A lane has to stay this far away from the edge of its sidewalk (m).
const LATERAL_MARGIN: f32 = 0.35;

/// Arrival tolerance (m).
const ARRIVE: f32 = 0.05;

/// Safety margin (s) added to the crossing time when the signal is checked.
const SIGNAL_MARGIN: f32 = 0.35;

/// Walk cycle phase advance per metre walked (rad/m).
const PHASE_PER_M: f32 = 4.2;

/// Probability that a pedestrian always carries an umbrella.
const UMBRELLA_HABIT: f32 = 0.09;

/// Rain / snow level from which everybody opens an umbrella.
const UMBRELLA_WEATHER: f32 = 0.15;

/// Probability of turning into a crosswalk that is merely *available*.
const CROSS_CHANCE: f32 = 0.62;

/// Probability per second to stop and stand around.
const IDLE_CHANCE: f32 = 0.05;

/// Minimum / maximum duration of an idle stop (s).
const IDLE_MIN: f32 = 1.5;
const IDLE_MAX: f32 = 7.0;

/// Pedestrian states (contract values).
const ST_WALK: f32 = 0.0;
const ST_WAIT: f32 = 1.0;
const ST_CROSS: f32 = 2.0;
const ST_IDLE: f32 = 3.0;

/// Internal walker modes.
const M_WALK: u8 = 0;
const M_IDLE: u8 = 1;

/// Sentinel for "no line pending".
const NO_LINE: usize = usize::MAX;

// ---------------------------------------------------------------------------
// runtime geometry
// ---------------------------------------------------------------------------

/// A crosswalk, resolved for the pedestrian module.
#[derive(Clone, Copy, Debug)]
struct CwRt {
    /// Extent along the crossing axis (the axis the pedestrian walks on).
    a0: f32,
    a1: f32,
    /// Extent along the perpendicular axis.
    p0: f32,
    p1: f32,
    /// The axis the pedestrian walks along inside the zebra.
    axis: u8,
    /// The traffic axis that is blocked while the pedestrian is on it.
    conflict: u8,
    /// Index into `Peds::crosswalk_counts`.
    slot: usize,
}

impl CwRt {
    /// True when the point is inside the rectangle (inclusive bounds).
    fn contains(&self, x: f32, z: f32) -> bool {
        if self.axis == AXIS_X {
            x >= self.a0 && x <= self.a1 && z >= self.p0 && z <= self.p1
        } else {
            z >= self.a0 && z <= self.a1 && x >= self.p0 && x <= self.p1
        }
    }

    /// The crossing axis extent seen from a line with axis `axis`.
    fn span_along(&self, axis: u8) -> (f32, f32) {
        if axis == self.axis { (self.a0, self.a1) } else { (self.p0, self.p1) }
    }

    /// The perpendicular extent seen from a line with axis `axis`.
    fn span_across(&self, axis: u8) -> (f32, f32) {
        if axis == self.axis { (self.p0, self.p1) } else { (self.a0, self.a1) }
    }
}

/// A walkable line: the long axis of one of the layout sidewalks.
#[derive(Clone, Copy, Debug)]
struct LineRt {
    /// The axis the pedestrians walk along.
    axis: u8,
    /// Extent along the walking axis.
    a0: f32,
    a1: f32,
    /// Extent along the lateral axis.
    lat0: f32,
    lat1: f32,
    /// Index of the sidewalk this line was built from.
    sidewalk: usize,
}

impl LineRt {
    /// Coordinate along the walking axis.
    fn along(&self, x: f32, z: f32) -> f32 {
        if self.axis == AXIS_X { x } else { z }
    }

    /// Coordinate along the lateral axis.
    fn lateral(&self, x: f32, z: f32) -> f32 {
        if self.axis == AXIS_X { z } else { x }
    }

    /// World position of the point `a` along the axis, `lat` beside it.
    fn world(&self, a: f32, lat: f32) -> (f32, f32) {
        if self.axis == AXIS_X { (a, lat) } else { (lat, a) }
    }

    /// The usable lateral range (kept away from the kerb).
    fn lat_range(&self) -> (f32, f32) {
        (self.lat0 + LATERAL_MARGIN, self.lat1 - LATERAL_MARGIN)
    }
}

/// One waypoint of a pedestrian plan.
#[derive(Clone, Copy, Debug)]
struct Node {
    x: f32,
    z: f32,
    /// Crosswalk the pedestrian has to wait for at this node (-1 = none).
    gate: i32,
    /// Distance that has to be covered inside that crosswalk (m).
    cross_len: f32,
    /// The pedestrian has to wrap around to the other end of the line.
    wrap: bool,
}

impl Node {
    fn point(x: f32, z: f32) -> Node {
        Node { x, z, gate: -1, cross_len: 0.0, wrap: false }
    }
}

/// A ready made plan (a short list of waypoints).
struct Plan {
    nodes: Vec<Node>,
    /// Distance from the pedestrian to the first node (for the "nearest
    /// event" search).
    dist: f32,
    /// The plan may be skipped (the pedestrian simply keeps walking).
    optional: bool,
    /// The line the pedestrian ends up on (only when it changes).
    line: usize,
}

// ---------------------------------------------------------------------------
// pedestrian
// ---------------------------------------------------------------------------

/// One pedestrian.
#[derive(Clone, Debug)]
struct Walker {
    x: f32,
    z: f32,
    heading: f32,
    speed: f32,
    /// Contract state (0 walk, 1 wait, 2 cross, 3 idle).
    state: f32,
    /// Walk line the pedestrian currently uses.
    line: usize,
    /// Lateral offset on that line.
    lat: f32,
    /// Direction along the line (+1 / -1).
    dir: f32,
    /// Remaining waypoints.
    route: Vec<Node>,
    /// Internal mode (walking / idling).
    mode: u8,
    /// Remaining idle time.
    timer: f32,
    /// True while the pedestrian is blocked by a red light.
    waiting: bool,
    /// Preferred walking speed (m/s).
    base: f32,
    /// Height multiplier.
    scale: f32,
    /// Palette index (0..5).
    tint: u8,
    /// Always carries an umbrella.
    habit: bool,
    /// Umbrella currently open.
    umbrella: bool,
    /// Walk cycle phase (rad).
    phase: f32,
    /// Crosswalk the pedestrian currently occupies (-1 = none).
    cw: i32,
    /// Line the pedestrian moves to when the current plan ends.
    pending_line: usize,
}

impl Walker {
    fn new() -> Walker {
        Walker {
            x: 0.0,
            z: 0.0,
            heading: 0.0,
            speed: 0.0,
            state: ST_WALK,
            line: 0,
            lat: 0.0,
            dir: 1.0,
            route: Vec::new(),
            mode: M_WALK,
            timer: 0.0,
            waiting: false,
            base: SPEED_MIN,
            scale: 1.0,
            tint: 0,
            habit: false,
            umbrella: false,
            phase: 0.0,
            cw: -1,
            pending_line: NO_LINE,
        }
    }

    /// Speed used while crossing a zebra (never above `SPEED_MAX`).
    fn cross_speed(&self) -> f32 {
        self.base.max(CROSS_SPEED_FLOOR).min(SPEED_MAX)
    }

    /// Advance one step.
    fn step(&mut self, dt: f32, ctx: &Ctx, rng: &mut Rng) {
        if self.mode == M_IDLE {
            self.timer -= dt;
            self.speed = 0.0;
            self.phase = 0.0;
            self.waiting = false;
            if self.timer <= 0.0 {
                self.mode = M_WALK;
                self.plan(ctx, rng);
            }
            return;
        }
        self.advance(dt, ctx, rng);
    }

    /// Move towards the current waypoint.
    fn advance(&mut self, dt: f32, ctx: &Ctx, rng: &mut Rng) {
        if self.route.is_empty() {
            self.plan(ctx, rng);
            if self.route.is_empty() {
                self.speed = 0.0;
                self.phase = 0.0;
                return;
            }
        }

        let node = self.route[0];
        let dx = node.x - self.x;
        let dz = node.z - self.z;
        let dist = (dx * dx + dz * dz).sqrt();

        if dist <= ARRIVE {
            // Arrived at the waypoint.
            if node.gate >= 0 {
                let cw = node.gate as usize;
                if !gate_open(ctx, cw, node.cross_len, self.cross_speed()) {
                    // Wait for the light - outside of the crosswalk.
                    self.waiting = true;
                    self.speed = 0.0;
                    self.phase = 0.0;
                    return;
                }
            }
            if node.wrap {
                self.wrap(ctx);
                self.apply_pending_line(ctx);
                self.plan(ctx, rng);
                return;
            }
            self.route.remove(0);
            if self.route.is_empty() {
                self.apply_pending_line(ctx);
                self.plan(ctx, rng);
            }
            return;
        }

        // Walk.
        self.waiting = false;
        let mut sp = self.base;
        if self.cw >= 0 {
            // Never stop on a zebra - hurry instead.
            sp = self.cross_speed();
        }
        let step_len = (sp * dt).min(dist);
        let nx = self.x + dx / dist * step_len;
        let nz = self.z + dz / dist * step_len;
        let moved = ((nx - self.x).powi(2) + (nz - self.z).powi(2)).sqrt();
        self.x = nx;
        self.z = nz;
        self.speed = sp;
        self.heading = dz.atan2(dx);
        self.phase = (self.phase + moved * PHASE_PER_M) % std::f32::consts::TAU;

        // Sometimes stop and stand around - but never on a zebra.
        if self.cw < 0 && rng.chance(IDLE_CHANCE * dt) {
            self.mode = M_IDLE;
            self.timer = rng.range_f32(IDLE_MIN, IDLE_MAX);
            self.speed = 0.0;
            self.phase = 0.0;
        }
    }

    /// Teleport to the other end of the current line (despawn / respawn).
    fn wrap(&mut self, ctx: &Ctx) {
        let Some(l) = ctx.lines.get(self.line).copied() else { return };
        let target = if self.dir > 0.0 { l.a0 } else { l.a1 };
        let (x, z) = l.world(target, self.lat);
        if ctx.cw_at(x, z) >= 0 {
            // The end of the line is inside a zebra - turn around instead.
            self.dir = -self.dir;
            return;
        }
        self.x = x;
        self.z = z;
    }

    /// Switch to the line the pedestrian ended up on.
    fn apply_pending_line(&mut self, ctx: &Ctx) {
        if self.pending_line == NO_LINE {
            return;
        }
        let pending = self.pending_line;
        self.pending_line = NO_LINE;
        let Some(l) = ctx.lines.get(pending).copied() else { return };
        let old_axis = ctx.lines.get(self.line).map(|c| c.axis);
        self.line = pending;
        if old_axis != Some(l.axis) {
            // The orientation changed - pick a fresh direction.
            self.dir = 1.0;
        }
        let (lo, hi) = l.lat_range();
        let lat = l.lateral(self.x, self.z);
        self.lat = if hi > lo { lat.clamp(lo, hi) } else { lat };
    }

    /// Build the next plan.
    fn plan(&mut self, ctx: &Ctx, rng: &mut Rng) {
        self.route.clear();
        self.waiting = false;
        let Some(l) = ctx.lines.get(self.line).copied() else { return };
        let cur_a = l.along(self.x, self.z);

        // Mandatory events (the lane runs through a zebra) come first.
        if let Some(plan) = nearest_plan(ctx, l, cur_a, self.lat, self.dir, false) {
            self.apply_plan(plan);
            return;
        }
        // Optional events: the pedestrian may decide to cross.
        if let Some(plan) = nearest_plan(ctx, l, cur_a, self.lat, self.dir, true) {
            if rng.chance(CROSS_CHANCE) {
                self.apply_plan(plan);
                return;
            }
        }
        // Nothing to do but walk to the end of the line.
        let end = if self.dir > 0.0 { l.a1 } else { l.a0 };
        let (x, z) = l.world(end, self.lat);
        self.route.push(Node { x, z, gate: -1, cross_len: 0.0, wrap: true });
    }

    /// Install a plan.
    fn apply_plan(&mut self, plan: Plan) {
        self.route = plan.nodes;
        if plan.line != NO_LINE {
            self.pending_line = plan.line;
        }
    }
}

// ---------------------------------------------------------------------------
// plan construction
// ---------------------------------------------------------------------------

/// Everything the walkers need while they are simulated.
struct Ctx<'a> {
    cws: &'a [CwRt],
    lines: &'a [LineRt],
    sidewalks: &'a [Rect],
    traffic: &'a Traffic,
}

impl Ctx<'_> {
    /// Index of the crosswalk the point is on (-1 = none).
    fn cw_at(&self, x: f32, z: f32) -> i32 {
        for (i, c) in self.cws.iter().enumerate() {
            if c.contains(x, z) {
                return i as i32;
            }
        }
        -1
    }

    /// True when the point lies on one of the sidewalks.
    fn on_sidewalk(&self, x: f32, z: f32) -> bool {
        self.sidewalks.iter().any(|r| {
            let x0 = r.x0.min(r.x1);
            let x1 = r.x0.max(r.x1);
            let z0 = r.z0.min(r.z1);
            let z1 = r.z0.max(r.z1);
            x >= x0 && x <= x1 && z >= z0 && z <= z1
        })
    }

    /// True when both points lie on the same sidewalk rectangle.
    ///
    /// Sidewalks are convex, so the straight line between two points of the
    /// same rectangle never leaves it.
    fn same_sidewalk(&self, p0: (f32, f32), p1: (f32, f32)) -> bool {
        self.sidewalks.iter().any(|r| {
            let x0 = r.x0.min(r.x1);
            let x1 = r.x0.max(r.x1);
            let z0 = r.z0.min(r.z1);
            let z1 = r.z0.max(r.z1);
            let inside = |p: (f32, f32)| p.0 >= x0 && p.0 <= x1 && p.1 >= z0 && p.1 <= z1;
            inside(p0) && inside(p1)
        })
    }

    /// True when the point is neither on a sidewalk nor on a crosswalk.
    fn debug_off(&self, x: f32, z: f32) -> bool {
        !self.on_sidewalk(x, z) && self.cw_at(x, z) < 0
    }

    /// The walk line that belongs to the sidewalk the point is on.
    fn line_at(&self, x: f32, z: f32) -> Option<usize> {
        let mut found = None;
        for (i, r) in self.sidewalks.iter().enumerate() {
            let x0 = r.x0.min(r.x1);
            let x1 = r.x0.max(r.x1);
            let z0 = r.z0.min(r.z1);
            let z1 = r.z0.max(r.z1);
            if x >= x0 && x <= x1 && z >= z0 && z <= z1 {
                found = Some(i);
                break;
            }
        }
        let sidewalk = found?;
        self.lines.iter().position(|l| l.sidewalk == sidewalk)
    }
}

/// True when the pedestrian may enter the crosswalk right now.
fn gate_open(ctx: &Ctx, cw_idx: usize, cross_len: f32, speed: f32) -> bool {
    let Some(cw) = ctx.cws.get(cw_idx) else { return false };
    if ctx.traffic.signal_state(cw.conflict) != SIGNAL_RED {
        return false;
    }
    let need = cross_len / speed.max(0.1);
    let ttg = ctx.traffic.time_to_green(cw.conflict);
    ttg >= need + SIGNAL_MARGIN
}

/// Find the nearest event of the requested kind in front of the pedestrian.
fn nearest_plan(
    ctx: &Ctx,
    l: LineRt,
    cur_a: f32,
    cur_lat: f32,
    dir: f32,
    optional: bool,
) -> Option<Plan> {
    let mut best: Option<Plan> = None;
    for (ci, c) in ctx.cws.iter().enumerate() {
        let Some(plan) = build_plan(ctx, c, l, cur_a, cur_lat, dir, ci) else { continue };
        if plan.optional != optional {
            continue;
        }
        let better = match &best {
            None => true,
            Some(b) => plan.dist < b.dist,
        };
        if better {
            best = Some(plan);
        }
    }
    best
}

/// Build the plan that takes the pedestrian across one crosswalk.
fn build_plan(
    ctx: &Ctx,
    c: &CwRt,
    l: LineRt,
    cur_a: f32,
    cur_lat: f32,
    dir: f32,
    ci: usize,
) -> Option<Plan> {
    let aligned = l.axis == c.axis;
    let (span_lo, span_hi) = c.span_along(l.axis);
    let (cross_lo, cross_hi) = c.span_across(l.axis);
    if span_hi - span_lo <= 0.05 {
        return None;
    }
    // The near edge (in the walking direction) and the far edge.
    let (near, far) = if dir > 0.0 { (span_lo, span_hi) } else { (span_hi, span_lo) };

    if aligned {
        // The lane runs straight through the zebra: the pedestrian has to
        // walk across it, no turn involved.
        if cur_lat < cross_lo + LATERAL_MARGIN.min(0.2) || cur_lat > cross_hi - LATERAL_MARGIN.min(0.2) {
            return None;
        }
        // Already beyond the zebra? Then there is nothing to do.
        if (dir > 0.0 && cur_a > far) || (dir < 0.0 && cur_a < far) {
            return None;
        }
        let gate_a = near - dir * EDGE;
        let exit_a = far + dir * EDGE;
        let (gx, gz) = l.world(gate_a, cur_lat);
        let (ex, ez) = l.world(exit_a, cur_lat);
        if !ctx.on_sidewalk(gx, gz) || !ctx.on_sidewalk(ex, ez) {
            return None;
        }
        let cross_len = (far - near).abs();
        let nodes = vec![
            Node { x: gx, z: gz, gate: ci as i32, cross_len, wrap: false },
            Node::point(ex, ez),
        ];
        let dist = (gate_a - cur_a).abs();
        let line = ctx.line_at(ex, ez).unwrap_or(NO_LINE);
        return Some(Plan { nodes, dist, optional: false, line });
    }

    // The zebra is crossed sideways: the pedestrian turns into it.
    if span_hi - span_lo < 2.0 * CROSS_INSET + 0.2 {
        return None;
    }
    let tx = cur_a.clamp(span_lo + CROSS_INSET, span_hi - CROSS_INSET);
    let mid = (cross_lo + cross_hi) * 0.5;
    let inside = cur_lat > cross_lo && cur_lat < cross_hi;

    if inside {
        // The lane runs through the zebra - the pedestrian has to turn at the
        // near edge, it may not walk through it.
        if (dir > 0.0 && cur_a > near) || (dir < 0.0 && cur_a < near) {
            return None;
        }
        let gate_a = near - dir * EDGE;
        let (gx, gz) = l.world(gate_a, cur_lat);
        if !ctx.on_sidewalk(gx, gz) {
            return None;
        }
        let far_lat = if cur_lat < mid { cross_hi + EDGE } else { cross_lo - EDGE };
        let (mx, mz) = l.world(tx, cur_lat);
        let (ex, ez) = l.world(tx, far_lat);
        if !ctx.on_sidewalk(ex, ez) {
            return None;
        }
        let cross_len = (tx - gate_a).abs() + (far_lat - cur_lat).abs();
        let nodes = vec![
            Node { x: gx, z: gz, gate: ci as i32, cross_len, wrap: false },
            Node::point(mx, mz),
            Node::point(ex, ez),
        ];
        let dist = (gate_a - cur_a).abs();
        let line = ctx.line_at(ex, ez).unwrap_or(NO_LINE);
        return Some(Plan { nodes, dist, optional: false, line });
    }

    // The lane runs beside the zebra: the pedestrian may step sideways into
    // it, cross and continue on the other side.
    let near_lat = if cur_lat < mid { cross_lo - EDGE } else { cross_hi + EDGE };
    let far_lat = if cur_lat < mid { cross_hi + EDGE } else { cross_lo - EDGE };
    let (ax, az) = l.world(tx, cur_lat);
    let (gx, gz) = l.world(tx, near_lat);
    let (ex, ez) = l.world(tx, far_lat);
    if !ctx.on_sidewalk(gx, gz) || !ctx.on_sidewalk(ex, ez) {
        return None;
    }
    // The pedestrian may only turn when it is looking at the zebra.
    if (dir > 0.0 && tx < cur_a - 0.02) || (dir < 0.0 && tx > cur_a + 0.02) {
        return None;
    }
    let cross_len = (far_lat - near_lat).abs();
    let nodes = vec![
        Node::point(ax, az),
        Node { x: gx, z: gz, gate: ci as i32, cross_len, wrap: false },
        Node::point(ex, ez),
    ];
    let dist = (tx - cur_a).abs();
    let line = ctx.line_at(ex, ez).unwrap_or(NO_LINE);
    Some(Plan { nodes, dist, optional: true, line })
}

// ---------------------------------------------------------------------------
// pedestrians
// ---------------------------------------------------------------------------

pub struct Peds {
    /// The pedestrians.
    walkers: Vec<Walker>,
    /// Number of pedestrians on every crosswalk (index = crosswalk id).
    crosswalk_counts: Vec<u16>,
    rng: Rng,
    /// Crosswalks resolved for the pedestrian module.
    cws: Vec<CwRt>,
    /// Walk lines resolved from the sidewalks.
    lines: Vec<LineRt>,
    /// The sidewalks of the layout.
    sidewalks: Vec<Rect>,
}

impl Peds {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let mut peds = Peds {
            walkers: Vec::new(),
            crosswalk_counts: vec![0; layout.road.crosswalks.len()],
            rng: Rng::new(seed ^ 0x9ED_5),
            cws: Vec::new(),
            lines: Vec::new(),
            sidewalks: layout.sidewalks.clone(),
        };
        peds.build(layout);
        peds
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Peds::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, traffic: &Traffic) {
        let dt = sanitize_dt(dt);
        let want = target_ped_count(sanitize_density(env.ped_density));

        // Keep the population in sync with the environment.
        while self.walkers.len() < want {
            if !self.spawn() {
                break;
            }
        }
        while self.walkers.len() > want {
            self.walkers.pop();
        }

        let wet = env.rain > UMBRELLA_WEATHER || env.snow > UMBRELLA_WEATHER;

        {
            let Self { walkers, cws, lines, sidewalks, rng, .. } = self;
            let ctx = Ctx { cws: &cws[..], lines: &lines[..], sidewalks: &sidewalks[..], traffic };
            for w in walkers.iter_mut() {
                w.step(dt, &ctx, rng);
                w.umbrella = wet || w.habit;
                w.cw = ctx.cw_at(w.x, w.z);
                w.state = if w.cw >= 0 {
                    ST_CROSS
                } else if w.mode == M_IDLE {
                    ST_IDLE
                } else if w.waiting {
                    ST_WAIT
                } else {
                    ST_WALK
                };
                if ctx.debug_off(w.x, w.z) {
                    eprintln!("OFF: {w:?}");
                }
            }
        }

        self.recount();
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        out.reserve(self.walkers.len() * PED_STRIDE);
        for w in &self.walkers {
            out.push(w.x);
            out.push(w.z);
            out.push(w.heading);
            out.push(w.speed);
            out.push(w.state);
            out.push(if w.umbrella { 1.0 } else { 0.0 });
            out.push(w.scale);
            out.push(w.phase);
            out.push(w.tint as f32);
            out.push(0.0);
        }
    }

    pub fn count(&self) -> usize {
        self.walkers.len()
    }

    /// Number of pedestrians currently on each crosswalk (index = crosswalk id).
    /// Traffic uses this to yield.
    pub fn crosswalk_counts(&self) -> &[u16] {
        &self.crosswalk_counts
    }

    // -- internals ----------------------------------------------------------

    /// Resolve the layout into crosswalks and walk lines.
    fn build(&mut self, layout: &Layout) {
        self.cws.clear();
        self.lines.clear();
        self.sidewalks = layout.sidewalks.clone();

        let n = layout.road.crosswalks.len();
        for (pos, cw) in layout.road.crosswalks.iter().enumerate() {
            // The crosswalk counts are indexed by the crosswalk id; fall back
            // to the position when the ids are not a dense range (the traffic
            // module uses the same rule).
            let slot = if (cw.id as usize) < n { cw.id as usize } else { pos };
            let (a0, a1, p0, p1) = if cw.axis == AXIS_X {
                (cw.x0, cw.x1, cw.z0, cw.z1)
            } else {
                (cw.z0, cw.z1, cw.x0, cw.x1)
            };
            self.cws.push(CwRt {
                a0: a0.min(a1),
                a1: a0.max(a1),
                p0: p0.min(p1),
                p1: p0.max(p1),
                axis: cw.axis,
                conflict: if cw.axis == AXIS_X { AXIS_Z } else { AXIS_X },
                slot,
            });
        }
        self.crosswalk_counts = vec![0; n];

        for (i, r) in layout.sidewalks.iter().enumerate() {
            let x0 = r.x0.min(r.x1);
            let x1 = r.x0.max(r.x1);
            let z0 = r.z0.min(r.z1);
            let z1 = r.z0.max(r.z1);
            if !x0.is_finite() || !x1.is_finite() || !z0.is_finite() || !z1.is_finite() {
                continue;
            }
            let dx = x1 - x0;
            let dz = z1 - z0;
            if dx <= 0.05 && dz <= 0.05 {
                // Degenerate rectangle - nothing to walk on.
                continue;
            }
            let axis = if dx >= dz { AXIS_X } else { AXIS_Z };
            let (a0, a1, lat0, lat1) = if axis == AXIS_X {
                (x0, x1, z0, z1)
            } else {
                (z0, z1, x0, x1)
            };
            self.lines.push(LineRt { axis, a0, a1, lat0, lat1, sidewalk: i });
        }
    }

    /// Add one pedestrian. Returns false when there is nowhere to walk.
    fn spawn(&mut self) -> bool {
        if self.lines.is_empty() {
            return false;
        }
        let li = self.rng.range_u32(0, self.lines.len() as u32) as usize;
        let Some(l) = self.lines.get(li).copied() else { return false };
        let (lo, hi) = l.lat_range();
        if !(hi > lo) {
            return false;
        }
        let lat = self.rng.range_f32(lo, hi);
        let dir = if self.rng.chance(0.5) { 1.0 } else { -1.0 };

        // Find a spot that is not on a zebra.
        let mut a = self.rng.range_f32(l.a0, l.a1);
        let (mut x, mut z) = l.world(a, lat);
        let mut ok = false;
        for _ in 0..24 {
            if self.cw_at(x, z) < 0 {
                ok = true;
                break;
            }
            a += 0.75 * dir;
            if a > l.a1 {
                a = l.a0;
            }
            if a < l.a0 {
                a = l.a1;
            }
            let p = l.world(a, lat);
            x = p.0;
            z = p.1;
        }
        if !ok {
            // No free spot on this line - try another one.
            let lj = self.rng.range_u32(0, self.lines.len() as u32) as usize;
            let Some(l2) = self.lines.get(lj).copied() else { return false };
            let (lo2, hi2) = l2.lat_range();
            if !(hi2 > lo2) {
                return false;
            }
            let lat2 = self.rng.range_f32(lo2, hi2);
            let a2 = self.rng.range_f32(l2.a0, l2.a1);
            let p = l2.world(a2, lat2);
            if self.cw_at(p.0, p.1) >= 0 {
                return false;
            }
            let mut w = Walker::new();
            w.x = p.0;
            w.z = p.1;
            w.line = lj;
            w.lat = lat2;
            w.dir = dir;
            w.base = self.rng.range_f32(SPEED_MIN, SPEED_MAX);
            w.scale = self.rng.range_f32(SCALE_MIN, SCALE_MAX);
            w.tint = self.rng.range_u32(0, 6) as u8;
            w.habit = self.rng.chance(UMBRELLA_HABIT);
            w.heading = if dir > 0.0 { 0.0 } else { std::f32::consts::PI };
            w.phase = self.rng.range_f32(0.0, std::f32::consts::TAU);
            self.walkers.push(w);
            return true;
        }

        let mut w = Walker::new();
        w.x = x;
        w.z = z;
        w.line = li;
        w.lat = lat;
        w.dir = dir;
        w.base = self.rng.range_f32(SPEED_MIN, SPEED_MAX);
        w.scale = self.rng.range_f32(SCALE_MIN, SCALE_MAX);
        w.tint = self.rng.range_u32(0, 6) as u8;
        w.habit = self.rng.chance(UMBRELLA_HABIT);
        w.heading = if dir > 0.0 { 0.0 } else { std::f32::consts::PI };
        w.phase = self.rng.range_f32(0.0, std::f32::consts::TAU);
        self.walkers.push(w);
        true
    }

    /// Index of the crosswalk the point is on (-1 = none).
    fn cw_at(&self, x: f32, z: f32) -> i32 {
        for (i, c) in self.cws.iter().enumerate() {
            if c.contains(x, z) {
                return i as i32;
            }
        }
        -1
    }

    /// Recount the pedestrians on every crosswalk.
    fn recount(&mut self) {
        for c in self.crosswalk_counts.iter_mut() {
            *c = 0;
        }
        for w in &self.walkers {
            if w.cw < 0 {
                continue;
            }
            let Some(c) = self.cws.get(w.cw as usize) else { continue };
            if let Some(slot) = self.crosswalk_counts.get_mut(c.slot) {
                *slot = slot.saturating_add(1);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// free helpers
// ---------------------------------------------------------------------------

/// Clamp `dt` into the safe range; NaN becomes 0.
fn sanitize_dt(dt: f32) -> f32 {
    if dt.is_finite() { dt.clamp(0.0, MAX_STEP) } else { 0.0 }
}

/// Clamp the density into 0..1; NaN becomes 0.
fn sanitize_density(d: f32) -> f32 {
    if d.is_finite() { d.clamp(0.0, 1.0) } else { 0.0 }
}

/// Number of pedestrians that should be visible for a given density.
///
/// `0.05` -> ~6 pedestrians, `1.0` -> ~80, `0` -> nobody at all.
fn target_ped_count(density: f32) -> usize {
    if density <= 0.0 {
        return 0;
    }
    let count = if density < 0.05 {
        6.0 * (density / 0.05)
    } else {
        6.0 + 74.0 * ((density - 0.05) / 0.95)
    };
    if !count.is_finite() {
        return 0;
    }
    (count.round() as usize).min(MAX_PEDS)
}
