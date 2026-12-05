//! Pedestrians: sidewalk walkers with umbrellas and a crosswalk state machine.
//!
//! Design: every walker lives on a *sidewalk line* - a fixed Z coordinate
//! inside a sidewalk rectangle, split into X segments wherever the sidewalk is
//! interrupted (the cross street). Walkers walk along their line, turn around
//! at a segment end unless an axis-X crosswalk lets them continue across the
//! cross street, and may decide to cross the main street through an axis-Z
//! crosswalk.
//!
//! Anti-deadlock contract with the traffic module: traffic stops for any
//! crosswalk whose `crosswalk_counts()` entry is non-zero, so a pedestrian
//! - only enters a crosswalk while the conflicting traffic axis is red, with
//!   enough time left to finish before that axis turns green, and while no car
//!   is inside the crosswalk;
//! - never waits, idles or stops inside a crosswalk rectangle;
//! - always clears the crosswalk (speeding up if the phase is about to end).

use crate::consts::*;
use crate::layout::{Crosswalk, Layout, Rect};
use crate::rng::Rng;
use crate::traffic::Traffic;
use crate::weather::EnvState;

/// Distance a walker keeps from the edge of a crosswalk while waiting.
const WAIT_MARGIN: f32 = 0.4;
/// Speed multiplier while crossing (people hurry on a crosswalk).
const CROSS_BOOST: f32 = 1.5;
/// Slowest crossing speed: even a slow walker picks up the pace on a
/// crosswalk, otherwise nobody could clear the main street inside one cycle.
const CROSS_SPEED_MIN: f32 = 2.0;
/// Hard upper bound for a crossing speed (emergency hurry).
const CROSS_SPEED_MAX: f32 = 2.6;
/// Yellow duration of the conflicting axis: a walker must be out of the
/// crosswalk before the conflicting signal even turns yellow.
const GREEN_MARGIN: f32 = 2.5;
/// Extra safety margin on top of the computed crossing time.
const TIME_MARGIN: f32 = 0.6;
const WALK_SPEED_MIN: f32 = 1.1;
const WALK_SPEED_MAX: f32 = 1.6;
/// A walker gives up waiting after this long and turns around instead.
const PATIENCE: f32 = 40.0;
/// How far inside a crosswalk's span (along the crossing axis) a walker aims.
const CROSS_INSET: f32 = 0.5;

/// One sidewalk walking line: a Z coordinate plus the X segments it covers.
#[derive(Clone, Debug)]
struct Line {
    z: f32,
    /// Sorted, non-overlapping `[x0, x1]` intervals of walkable sidewalk.
    segs: Vec<(f32, f32)>,
}

/// What a walker is currently doing.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Plan {
    /// Walking along the line.
    Walk,
    /// Standing still on the sidewalk (not at a crosswalk).
    Idle,
    /// Walking to the waiting spot of `cw` (which may need a lateral move).
    Approach { cw: usize, x: f32, z: f32 },
    /// Standing at the waiting spot of `cw`, waiting for a safe moment.
    Waiting { cw: usize },
    /// Moving through `cw` towards `(x, z)`, which lies outside the crosswalk.
    Crossing { cw: usize, x: f32, z: f32 },
}

#[derive(Clone, Debug)]
struct Walker {
    line: usize,
    seg: usize,
    x: f32,
    z: f32,
    /// +1 / -1 along X.
    dir: f32,
    /// Personal walking speed (m/s).
    speed: f32,
    /// Current speed, reported to the renderer.
    cur_speed: f32,
    /// Last movement direction (radians, 0 = +X).
    heading: f32,
    plan: Plan,
    timer: f32,
    phase: f32,
    scale: f32,
    tint: u8,
    /// Carries an umbrella even when it is dry.
    habit: bool,
    /// Intends to cross the main street at the next opportunity.
    want_main: bool,
}

pub struct Peds {
    walkers: Vec<Walker>,
    crosswalk_counts: Vec<u16>,
    lines: Vec<Line>,
    crosswalks: Vec<Crosswalk>,
    sidewalks: Vec<Rect>,
    /// Cached "it is raining or snowing" flag for `write`.
    wet: bool,
    rng: Rng,
}

// ---------------------------------------------------------------------------
// construction
// ---------------------------------------------------------------------------

fn rect_depth(r: &Rect) -> (f32, f32) {
    ((r.x1 - r.x0).max(0.0), (r.z1 - r.z0).max(0.0))
}

impl Peds {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let lines = build_lines(layout);
        Peds {
            walkers: Vec::new(),
            crosswalk_counts: vec![0; layout.road.crosswalks.len()],
            lines,
            crosswalks: layout.road.crosswalks.clone(),
            sidewalks: layout.sidewalks.clone(),
            wet: false,
            rng: Rng::new(seed ^ 0x9ED5),
        }
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Peds::new(layout, seed);
    }

    // -- public API --------------------------------------------------------

    pub fn update(&mut self, dt: f32, env: &EnvState, traffic: &Traffic) {
        let dt = if dt.is_finite() { dt.clamp(0.0, MAX_STEP) } else { 0.0 };
        self.wet = env.rain > 0.15 || env.snow > 0.15;
        if dt <= 0.0 {
            self.recount();
            return;
        }

        self.match_population(env.ped_density);

        let crosswalks = &self.crosswalks;
        let lines = &self.lines;
        let sidewalks = &self.sidewalks;
        let mut rng = std::mem::replace(&mut self.rng, Rng::new(0));
        for i in 0..self.walkers.len() {
            let Some(w) = self.walkers.get(i) else { continue };
            let mut w = w.clone();
            step_walker(&mut w, dt, env, traffic, lines, crosswalks, sidewalks, &mut rng);
            if let Some(slot) = self.walkers.get_mut(i) {
                *slot = w;
            }
        }
        self.rng = rng;
        self.recount();
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        out.reserve(self.walkers.len() * PED_STRIDE);
        let wet = self.wet;
        for w in &self.walkers {
            out.push(w.x);
            out.push(w.z);
            out.push(w.heading);
            out.push(w.cur_speed);
            out.push(match w.plan {
                Plan::Walk | Plan::Approach { .. } => 0.0,
                Plan::Waiting { .. } => 1.0,
                Plan::Crossing { .. } => 2.0,
                Plan::Idle => 3.0,
            });
            out.push(if wet || w.habit { 1.0 } else { 0.0 });
            out.push(w.scale);
            out.push(w.phase);
            out.push(w.tint as f32);
            out.push(0.0);
        }
    }

    pub fn count(&self) -> usize {
        self.walkers.len()
    }

    /// Number of pedestrians currently inside each crosswalk (index = id).
    pub fn crosswalk_counts(&self) -> &[u16] {
        &self.crosswalk_counts
    }

    // -- internals ---------------------------------------------------------

    fn recount(&mut self) {
        for c in self.crosswalk_counts.iter_mut() {
            *c = 0;
        }
        for w in &self.walkers {
            for (i, cw) in self.crosswalks.iter().enumerate() {
                if inside_crosswalk(w.x, w.z, cw)
                    && let Some(slot) = self.crosswalk_counts.get_mut(i)
                {
                    *slot = slot.saturating_add(1);
                }
            }
        }
    }

    /// Add or remove walkers so the population follows `density` (0..1).
    fn match_population(&mut self, density: f32) {
        let d = if density.is_finite() { density.clamp(0.0, 1.0) } else { 0.0 };
        let target = if d <= 0.001 {
            0
        } else {
            (6.0 + 74.0 * ((d - 0.05) / 0.95).clamp(0.0, 1.0)).round() as usize
        }
        .min(MAX_PEDS);

        while self.walkers.len() < target && !self.lines.is_empty() {
            if let Some(w) = self.spawn_walker() {
                self.walkers.push(w);
            } else {
                break;
            }
        }
        while self.walkers.len() > target {
            // Remove a walker that is safely on a sidewalk, never one that is
            // crossing or waiting at a crosswalk.
            let Some(idx) = self
                .walkers
                .iter()
                .position(|w| matches!(w.plan, Plan::Walk | Plan::Idle))
            else {
                break;
            };
            self.walkers.remove(idx);
        }
    }

    fn spawn_walker(&mut self) -> Option<Walker> {
        let line_idx = self.rng.range_u32(0, self.lines.len() as u32) as usize;
        let line = self.lines.get(line_idx)?;
        if line.segs.is_empty() {
            return None;
        }
        let seg_idx = self.rng.range_u32(0, line.segs.len() as u32) as usize;
        let (x0, x1) = *line.segs.get(seg_idx)?;
        if x1 - x0 <= 1.0 {
            return None;
        }
        // Never spawn inside a crosswalk rectangle.
        for _ in 0..8 {
            let x = self.rng.range_f32(x0 + 0.5, x1 - 0.5);
            if self.crosswalks.iter().any(|cw| inside_crosswalk(x, line.z, cw)) {
                continue;
            }
            return Some(Walker {
                line: line_idx,
                seg: seg_idx,
                x,
                z: line.z,
                dir: if self.rng.chance(0.5) { 1.0 } else { -1.0 },
                speed: self.rng.range_f32(WALK_SPEED_MIN, WALK_SPEED_MAX),
                cur_speed: 0.0,
                heading: 0.0,
                plan: Plan::Walk,
                timer: 0.0,
                phase: self.rng.range_f32(0.0, std::f32::consts::TAU),
                scale: self.rng.range_f32(0.9, 1.15),
                tint: self.rng.range_u32(0, 6) as u8,
                habit: self.rng.chance(0.12),
                want_main: self.rng.chance(0.35),
            });
        }
        None
    }
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

const MAX_STEP: f32 = 0.1;

fn inside_crosswalk(x: f32, z: f32, cw: &Crosswalk) -> bool {
    x >= cw.x0 && x <= cw.x1 && z >= cw.z0 && z <= cw.z1
}

fn inside_sidewalk(x: f32, z: f32, sidewalks: &[Rect]) -> bool {
    sidewalks.iter().any(|r| inside_rect(x, z, r))
}

fn inside_rect(x: f32, z: f32, r: &Rect) -> bool {
    x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1
}

/// Build the sidewalk lines: two Z values per X-elongated sidewalk rectangle,
/// inset from both edges so a walker always stays on walkable ground.
fn build_lines(layout: &Layout) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    for r in &layout.sidewalks {
        let (w, d) = rect_depth(r);
        if w < 8.0 || d < 2.0 {
            continue;
        }
        let inset = (d * 0.24).clamp(0.6, 1.4);
        for z in [r.z0 + inset, r.z1 - inset] {
            if !(z > r.z0 + 0.2 && z < r.z1 - 0.2) {
                continue;
            }
            match lines.iter_mut().find(|l| (l.z - z).abs() < 0.05) {
                Some(line) => line.segs.push((r.x0, r.x1)),
                None => lines.push(Line { z, segs: vec![(r.x0, r.x1)] }),
            }
        }
    }
    for line in lines.iter_mut() {
        line.segs.sort_by(|a, b| a.0.total_cmp(&b.0));
        // Merge touching segments.
        let mut merged: Vec<(f32, f32)> = Vec::with_capacity(line.segs.len());
        for seg in line.segs.drain(..) {
            match merged.last_mut() {
                Some(last) if seg.0 <= last.1 + 0.05 => last.1 = last.1.max(seg.1),
                _ => merged.push(seg),
            }
        }
        line.segs = merged;
    }
    lines.retain(|l| !l.segs.is_empty());
    lines
}

/// Crosswalks that let a walker on `line` continue along X across a gap.
fn cross_x_candidates<'a>(line: &Line, crosswalks: &'a [Crosswalk]) -> Vec<&'a Crosswalk> {
    crosswalks
        .iter()
        .filter(|cw| cw.axis == AXIS_X && line.z >= cw.z0 + 0.1 && line.z <= cw.z1 - 0.1)
        .collect()
}

/// The crosswalk a walker should use to reach the other side of the main
/// street, if any: an axis-Z crosswalk whose X span contains `x`.
fn main_crosswalk_at(x: f32, crosswalks: &[Crosswalk]) -> Option<&Crosswalk> {
    crosswalks
        .iter()
        .find(|cw| cw.axis == AXIS_Z && x >= cw.x0 + CROSS_INSET && x <= cw.x1 - CROSS_INSET)
}

// ---------------------------------------------------------------------------
// walker update
// ---------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn step_walker(
    w: &mut Walker,
    dt: f32,
    _env: &EnvState,
    traffic: &Traffic,
    lines: &[Line],
    crosswalks: &[Crosswalk],
    sidewalks: &[Rect],
    rng: &mut Rng,
) {
    let Some(line) = lines.get(w.line) else {
        w.cur_speed = 0.0;
        return;
    };
    let Some(seg) = line.segs.get(w.seg).copied() else {
        w.cur_speed = 0.0;
        return;
    };

    match w.plan {
        Plan::Idle => {
            w.cur_speed = 0.0;
            w.phase = 0.0;
            w.timer -= dt;
            if w.timer <= 0.0 {
                w.plan = Plan::Walk;
            }
        }
        Plan::Walk => {
            // Maybe stop for a moment (never inside a crosswalk).
            if rng.chance(dt * 0.02) {
                w.plan = Plan::Idle;
                w.timer = rng.range_f32(2.0, 6.0);
                w.cur_speed = 0.0;
                w.phase = 0.0;
                return;
            }
            // Decide to cross the main street?
            if w.want_main
                && let Some(cw) = main_crosswalk_at(w.x, crosswalks)
            {
                let wait_z = waiting_z(w.z, cw);
                w.plan = Plan::Approach {
                    cw: cw.id as usize,
                    x: w.x.clamp(cw.x0 + CROSS_INSET, cw.x1 - CROSS_INSET),
                    z: wait_z,
                };
                w.want_main = false;
                return;
            }
            let next = w.x + w.dir * w.speed * dt;
            let (lo, hi) = seg;
            let limit = if w.dir > 0.0 { hi } else { lo };
            // Never walk into a crosswalk unplanned: plan the crossing instead.
            if let Some(cw) = crosswalks.iter().find(|cw| inside_crosswalk(next, w.z, cw)) {
                let wait_x = if w.dir > 0.0 { cw.x0 - WAIT_MARGIN } else { cw.x1 + WAIT_MARGIN };
                let wait_z = waiting_z(w.z, cw);
                w.plan = Plan::Approach { cw: cw.id as usize, x: wait_x, z: wait_z };
                return;
            }
            if (next - limit) * w.dir <= 0.0 {
                advance(w, next, w.z, w.speed, dt);
                return;
            }
            // Segment end: continue through an axis-X crosswalk if there is one.
            let cands = cross_x_candidates(line, crosswalks);
            let target = cands.iter().find(|cw| {
                let near = if w.dir > 0.0 { cw.x0 } else { cw.x1 };
                (near - limit).abs() < 1.0
            });
            match target {
                Some(cw) => {
                    let wait_x = if w.dir > 0.0 { cw.x0 - WAIT_MARGIN } else { cw.x1 + WAIT_MARGIN };
                    w.plan = Plan::Approach { cw: cw.id as usize, x: wait_x, z: w.z };
                }
                None => {
                    w.dir = -w.dir;
                }
            }
        }
        Plan::Approach { cw, x, z } => {
            // Walk towards the waiting spot: X first, then Z (both stay on the
            // sidewalk because the spot is inside the sidewalk rectangle).
            let dx = x - w.x;
            let dz = z - w.z;
            let step = w.speed * dt;
            if dx.abs() > step {
                let nx = w.x + dx.signum() * step;
                advance(w, nx, w.z, w.speed, dt);
            } else if dz.abs() > step {
                let nz = w.z + dz.signum() * step;
                advance(w, w.x, nz, w.speed, dt);
            } else {
                w.x = x;
                w.z = z;
                w.cur_speed = 0.0;
                let on_ground = inside_sidewalk(x, z, sidewalks)
                    && !crosswalks.iter().any(|c| inside_crosswalk(x, z, c));
                if crosswalks.get(cw).is_some() && on_ground {
                    w.plan = Plan::Waiting { cw };
                    w.timer = PATIENCE;
                    w.phase = 0.0;
                } else {
                    // Not a usable waiting spot (odd layout): walk on instead.
                    w.plan = Plan::Walk;
                    w.dir = -w.dir;
                }
            }
        }
        Plan::Waiting { cw } => {
            w.cur_speed = 0.0;
            w.phase = 0.0;
            w.timer -= dt;
            let Some(c) = crosswalks.get(cw) else {
                w.plan = Plan::Walk;
                return;
            };
            // Safety net: if something pushed us into the crosswalk, leave it.
            if inside_crosswalk(w.x, w.z, c) {
                let (ex, ez) = exit_point(w, c);
                w.plan = Plan::Crossing { cw, x: ex, z: ez };
                return;
            }
            if can_cross(w, c, traffic) {
                let (ex, ez) = exit_point(w, c);
                w.plan = Plan::Crossing { cw, x: ex, z: ez };
            } else if w.timer <= 0.0 {
                // Give up: turn around and keep walking on the sidewalk.
                w.plan = Plan::Walk;
                w.dir = -w.dir;
            }
        }
        Plan::Crossing { cw, x, z } => {
            let Some(c) = crosswalks.get(cw) else {
                w.plan = Plan::Walk;
                return;
            };
            let conflict = conflict_axis(c);
            let remaining = ((x - w.x).powi(2) + (z - w.z).powi(2)).sqrt();
            let mut speed = (w.speed * CROSS_BOOST).max(CROSS_SPEED_MIN);
            // Hurry up when the phase is running out.
            let left = traffic.time_to_green(conflict);
            if remaining > 0.05 {
                let need = remaining / speed.max(0.1);
                if need + GREEN_MARGIN * 0.5 > left {
                    speed = speed.max(CROSS_SPEED_MAX);
                }
            }
            let step = speed * dt;
            if remaining <= step {
                w.x = x;
                w.z = z;
                w.cur_speed = speed;
                w.phase = (w.phase + remaining * 4.0) % std::f32::consts::TAU;
                finish_crossing(w, lines, c);
            } else {
                let k = step / remaining;
                advance(w, w.x + (x - w.x) * k, w.z + (z - w.z) * k, speed, dt);
            }
        }
    }
}

/// Move a walker to `(nx, nz)`, updating heading, phase and reported speed.
fn advance(w: &mut Walker, nx: f32, nz: f32, speed: f32, dt: f32) {
    let dx = nx - w.x;
    let dz = nz - w.z;
    let dist = (dx * dx + dz * dz).sqrt();
    if dist > 1e-5 {
        w.heading = dz.atan2(dx);
    }
    w.x = nx;
    w.z = nz;
    w.cur_speed = speed;
    w.phase = (w.phase + dist * 4.0) % std::f32::consts::TAU;
    let _ = dt;
}

/// The traffic axis a crosswalk conflicts with.
fn conflict_axis(cw: &Crosswalk) -> u8 {
    if cw.axis == AXIS_Z { AXIS_X } else { AXIS_Z }
}

/// Waiting spot on the walker's own side of the crosswalk.
fn waiting_z(z: f32, cw: &Crosswalk) -> f32 {
    if cw.axis == AXIS_Z {
        if z < (cw.z0 + cw.z1) * 0.5 { cw.z0 - WAIT_MARGIN } else { cw.z1 + WAIT_MARGIN }
    } else {
        z
    }
}

/// Point just outside the far edge of the crosswalk, on the walker's line
/// (axis X) or on the opposite sidewalk (axis Z).
fn exit_point(w: &Walker, cw: &Crosswalk) -> (f32, f32) {
    if cw.axis == AXIS_X {
        if w.dir > 0.0 { (cw.x1 + WAIT_MARGIN, w.z) } else { (cw.x0 - WAIT_MARGIN, w.z) }
    } else if w.z < (cw.z0 + cw.z1) * 0.5 {
        (w.x, cw.z1 + WAIT_MARGIN)
    } else {
        (w.x, cw.z0 - WAIT_MARGIN)
    }
}

/// Crossing length in metres for the current walker.
fn cross_len(w: &Walker, cw: &Crosswalk) -> f32 {
    let (ex, ez) = exit_point(w, cw);
    ((ex - w.x).powi(2) + (ez - w.z).powi(2)).sqrt()
}

/// The anti-deadlock gate: may this walker start crossing right now?
fn can_cross(w: &Walker, cw: &Crosswalk, traffic: &Traffic) -> bool {
    let conflict = conflict_axis(cw);
    if traffic.signal_state(conflict) != SIGNAL_RED {
        return false;
    }
    let len = cross_len(w, cw);
    let speed = (w.speed * CROSS_BOOST).clamp(CROSS_SPEED_MIN, CROSS_SPEED_MAX);
    let need = len / speed + GREEN_MARGIN + TIME_MARGIN;
    if traffic.time_to_green(conflict) < need {
        return false;
    }
    !traffic.crosswalk_occupied_by_car(cw.id as usize)
}

/// After a crossing: adopt the line/segment that contains the new position.
fn finish_crossing(w: &mut Walker, lines: &[Line], cw: &Crosswalk) {
    w.plan = Plan::Walk;
    w.cur_speed = w.speed;
    // Prefer a line on the far side whose segment contains the walker.
    let target_z = w.z;
    let mut best: Option<(usize, usize, f32)> = None;
    for (li, line) in lines.iter().enumerate() {
        if (line.z - target_z).abs() > 3.0 {
            continue;
        }
        for (si, (x0, x1)) in line.segs.iter().enumerate() {
            if w.x >= x0 - 0.05 && w.x <= x1 + 0.05 {
                let d = (line.z - target_z).abs();
                if best.is_none() || d < best.unwrap().2 {
                    best = Some((li, si, d));
                }
            }
        }
    }
    match best {
        Some((li, si, _)) => {
            w.line = li;
            w.seg = si;
            if let Some(line) = lines.get(li) {
                w.z = line.z;
            }
        }
        None => {
            // No line here: walk back the way we came.
            if cw.axis == AXIS_X {
                w.dir = -w.dir;
            } else {
                w.z = target_z;
            }
        }
    }
}
