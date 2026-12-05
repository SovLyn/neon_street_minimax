//! Traffic: lanes, car following, traffic lights, spawn/despawn.
//!
//! Owned by the traffic agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.
//!
//! Model
//! -----
//! * Longitudinal control uses the **Intelligent Driver Model** (IDM). A car
//!   accelerates towards its desired speed, keeps a time headway behind the
//!   car in front and brakes for "virtual leaders" (stop lines, crosswalks
//!   with pedestrians on them).
//! * A car's longitudinal position is stored as `t`: the distance from the
//!   *entry* of its lane, measured along the driving direction. The lane
//!   runtime data resolves `dir`, so the rest of the code never has to reason
//!   about the sign of the axis.
//! * Heading follows the XZ direction-angle convention of the contract:
//!   `0` = +X, `PI/2` = +Z, i.e. the driving direction is `(cos h, sin h)`
//!   in `(x, z)`.

use crate::consts::*;
use crate::layout::Layout;
use crate::peds::Peds;
use crate::rng::Rng;
use crate::weather::EnvState;

// ---------------------------------------------------------------------------
// tuning constants
// ---------------------------------------------------------------------------

/// Largest accepted time step (mirrors `World::MAX_DT`).
const MAX_STEP: f32 = 0.1;

/// Signal cycle: main green, main yellow, all red, cross green, cross yellow,
/// all red.
const PHASE_DUR: [f32; 6] = [11.0, 2.5, 1.5, 8.0, 2.5, 1.5];

const PHASE_MAIN_GREEN: u8 = 0;
const PHASE_MAIN_YELLOW: u8 = 1;
#[allow(dead_code)]
const PHASE_ALL_RED_1: u8 = 2;
const PHASE_CROSS_GREEN: u8 = 3;
const PHASE_CROSS_YELLOW: u8 = 4;
#[allow(dead_code)]
const PHASE_ALL_RED_2: u8 = 5;

/// IDM parameters for the car in front (bumper to bumper).
const IDM_A_MAX: f32 = 2.0; // maximum acceleration (m/s^2)
const IDM_B_COMF: f32 = 2.5; // comfortable deceleration (m/s^2)
const IDM_B_MAX: f32 = 6.0; // emergency deceleration (m/s^2)
const IDM_S0: f32 = 2.5; // minimum bumper gap (m)
const IDM_T: f32 = 1.35; // desired time headway (s)
/// Gap kept in front of a static obstacle (stop line, crosswalk).
const IDM_S0_STATIC: f32 = 0.4;

/// Deceleration a driver is still comfortable with - used to decide whether a
/// car can still stop for a yellow light.
const YELLOW_BRAKE_LIMIT: f32 = 2.5;

/// Speed envelope of the simulation (m/s).
const SPEED_MIN: f32 = 9.0;
const SPEED_MAX: f32 = 14.0;

/// Free space needed at the lane entry before a new car may appear (m).
const SPAWN_GAP: f32 = 3.0;
/// Cars per second spawned when the whole fleet is missing.
const SPAWN_RATE_MIN: f32 = 2.0;
/// Cars per second spawned when the fleet is far below its target.
const SPAWN_RATE_MAX: f32 = 10.0;

/// Car kinds (contract: 0 sedan, 1 van, 2 truck, 3 taxi).
const KIND_SEDAN: u8 = 0;
const KIND_VAN: u8 = 1;
const KIND_TRUCK: u8 = 2;
const KIND_TAXI: u8 = 3;

// ---------------------------------------------------------------------------
// runtime data
// ---------------------------------------------------------------------------

/// A crosswalk that runs across one lane.
#[derive(Clone, Copy, Debug)]
struct Crossing {
    /// Index into `Peds::crosswalk_counts()`.
    id: usize,
    /// Lane parameter of the near edge - the car must not pass it.
    enter_t: f32,
    /// Lane parameter of the far edge - the car has left the crosswalk here.
    leave_t: f32,
}

/// One lane, resolved from the layout.
#[derive(Clone, Debug)]
struct LaneRt {
    /// `AXIS_X` (lane runs along X) or `AXIS_Z`.
    axis: u8,
    /// Perpendicular centre of the lane (Z for `AXIS_X`, X for `AXIS_Z`).
    coord: f32,
    /// Travel direction along the axis, +1 or -1.
    dir: f32,
    /// Axis coordinate of the lane entry (`t = 0`).
    entry: f32,
    /// Drivable length (m).
    len: f32,
    /// Nominal speed of the lane (m/s).
    speed: f32,
    /// Lane parameter of the stop line, if the lane has one.
    stop_t: Option<f32>,
    /// Crosswalks this lane runs over (ordered by `enter_t`).
    crossings: Vec<Crossing>,
}

impl LaneRt {
    /// World position of a car at lane parameter `t`.
    fn world_pos(&self, t: f32) -> (f32, f32) {
        let along = self.entry + self.dir * t;
        if self.axis == AXIS_Z { (self.coord, along) } else { (along, self.coord) }
    }

    /// Heading of a car travelling on this lane (radians, 0 = +X).
    fn heading(&self) -> f32 {
        match (self.axis, self.dir > 0.0) {
            (AXIS_Z, true) => std::f32::consts::FRAC_PI_2,
            (AXIS_Z, false) => -std::f32::consts::FRAC_PI_2,
            (_, true) => 0.0,
            (_, false) => std::f32::consts::PI,
        }
    }
}

/// One simulated car.
#[derive(Clone, Debug)]
struct Car {
    /// Index into `Traffic::lanes`.
    lane: u32,
    /// Distance from the lane entry (m).
    t: f32,
    /// Current speed (m/s).
    speed: f32,
    length: f32,
    width: f32,
    height: f32,
    kind: u8,
    tint: u8,
    /// Desired speed (m/s).
    v0: f32,
    /// Last longitudinal acceleration (m/s^2).
    acc: f32,
    /// 1.0 while braking / waiting.
    brake: f32,
}

/// New state of one car, computed in a scratch buffer.
#[derive(Clone, Copy, Debug, Default)]
struct CarState {
    t: f32,
    speed: f32,
    acc: f32,
    brake: f32,
}

/// IDM parameter set.
#[derive(Clone, Copy, Debug)]
struct Idm {
    /// Maximum acceleration (m/s^2).
    a: f32,
    /// Comfortable deceleration (m/s^2).
    b: f32,
    /// Minimum bumper gap (m).
    s0: f32,
    /// Desired time headway (s); 0 for stationary obstacles.
    t: f32,
}

impl Idm {
    /// Longitudinal acceleration for `v` (m/s) with an optional leader.
    ///
    /// `gap` is the bumper-to-bumper distance to the leader and `lead_v` its
    /// speed; `None` means the road ahead is free.
    fn accel(&self, v: f32, v0: f32, gap: Option<f32>, lead_v: f32) -> f32 {
        let v0 = if v0 > 0.1 { v0 } else { 0.1 };
        let free = 1.0 - (v / v0).powi(4);
        let Some(gap) = gap else { return self.a * free };
        let s = gap.max(0.05);
        let dv = v - lead_v;
        let s_star = self.s0 + (self.t * v + v * dv / (2.0 * (self.a * self.b).sqrt())).max(0.0);
        self.a * (free - (s_star / s).powi(2))
    }
}

/// IDM tuned for the car in front.
const IDM_LEADER: Idm = Idm { a: IDM_A_MAX, b: IDM_B_COMF, s0: IDM_S0, t: IDM_T };
/// IDM tuned for a stationary obstacle (stop line, occupied crosswalk).
const IDM_STATIC: Idm = Idm { a: IDM_A_MAX, b: IDM_B_COMF, s0: IDM_S0_STATIC, t: 0.0 };

// ---------------------------------------------------------------------------
// traffic
// ---------------------------------------------------------------------------

pub struct Traffic {
    /// Axis of every traffic light in `layout.traffic_lights` order.
    light_axes: Vec<u8>,
    signals: Vec<f32>,
    cars: Vec<Car>,
    /// Lanes resolved from the layout.
    lanes: Vec<LaneRt>,
    /// Reused scratch buffer, avoids per frame allocations.
    scratch: Vec<CarState>,
    /// Reused flags of the cars that are dropped when the density drops.
    drop_flags: Vec<bool>,
    rng: Rng,
    phase_time: f32,
    /// 0 = main green, 1 = main yellow, 2 = all red, 3 = cross green,
    /// 4 = cross yellow, 5 = all red.
    phase: u8,
    /// Fractional car budget for the spawner.
    spawn_credit: f32,
}

impl Traffic {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let mut t = Traffic {
            light_axes: layout.traffic_lights.iter().map(|l| l.axis).collect(),
            signals: vec![SIGNAL_RED as f32; layout.traffic_lights.len()],
            cars: Vec::new(),
            lanes: Vec::new(),
            scratch: Vec::new(),
            drop_flags: Vec::new(),
            rng: Rng::new(seed ^ 0x007A_FF1C),
            phase_time: 0.0,
            phase: PHASE_MAIN_GREEN,
            spawn_credit: 0.0,
        };
        t.build_lanes(layout);
        t.refresh_signals();
        t
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Traffic::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, peds: &Peds) {
        let dt = sanitize_dt(dt);
        self.advance_phase(dt);
        self.refresh_signals();

        let target = target_car_count(sanitize_density(env.traffic_density));
        self.update_spawn(dt, target);
        self.trim_to_target(target);
        self.step_cars(dt, peds);
        self.cull_cars();
    }

    pub fn write_cars(&self, out: &mut Vec<f32>) {
        out.clear();
        out.reserve(self.cars.len() * CAR_STRIDE);
        for car in &self.cars {
            let (x, z, heading) = match self.lanes.get(car.lane as usize) {
                Some(lane) => {
                    let (x, z) = lane.world_pos(car.t);
                    (x, z, lane.heading())
                }
                None => (0.0, 0.0, 0.0),
            };
            out.push(x);
            out.push(z);
            out.push(heading);
            out.push(car.speed);
            out.push(car.length);
            out.push(car.width);
            out.push(car.height);
            out.push(car.kind as f32);
            out.push(car.tint as f32);
            out.push(car.brake);
        }
    }

    /// One `SIGNAL_*` value per entry of `layout.traffic_lights`, in order.
    pub fn write_signals(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.signals);
    }

    pub fn car_count(&self) -> usize {
        self.cars.len()
    }

    /// Signal state for traffic travelling along `axis`
    /// (`AXIS_X` = main street, `AXIS_Z` = cross street).
    pub fn signal_state(&self, axis: u8) -> u8 {
        match axis {
            AXIS_X => match self.phase {
                PHASE_MAIN_GREEN => SIGNAL_GREEN,
                PHASE_MAIN_YELLOW => SIGNAL_YELLOW,
                _ => SIGNAL_RED,
            },
            AXIS_Z => match self.phase {
                PHASE_CROSS_GREEN => SIGNAL_GREEN,
                PHASE_CROSS_YELLOW => SIGNAL_YELLOW,
                _ => SIGNAL_RED,
            },
            _ => SIGNAL_RED,
        }
    }

    /// Seconds until traffic on `axis` gets a green light again.
    pub fn time_to_green(&self, axis: u8) -> f32 {        let target = match axis {
            AXIS_X => PHASE_MAIN_GREEN,
            AXIS_Z => PHASE_CROSS_GREEN,
            _ => return 0.0,
        };
        if self.signal_state(axis) == SIGNAL_GREEN {
            return 0.0;
        }
        self.time_to_phase(target)
    }

    /// True while at least one car overlaps crosswalk `id` (its body is between
    /// the crosswalk's entry and exit on a lane that runs over it).
    ///
    /// Pedestrians use this before stepping onto a crosswalk: cars already
    /// inside keep driving, so a pedestrian must not walk into them.
    pub fn crosswalk_occupied_by_car(&self, id: usize) -> bool {
        for (lane_idx, lane) in self.lanes.iter().enumerate() {
            if !lane.crossings.iter().any(|c| c.id == id) {
                continue;
            }
            for car in &self.cars {
                if car.lane as usize != lane_idx {
                    continue;
                }
                let front = car.t + car.length * 0.5;
                let rear = car.t - car.length * 0.5;
                for c in lane.crossings.iter().filter(|c| c.id == id) {
                    if front > c.enter_t && rear < c.leave_t {
                        return true;
                    }
                }
            }
        }
        false
    }

    // -- internals ----------------------------------------------------------

    /// Resolve the lanes of the layout into runtime data.
    fn build_lanes(&mut self, layout: &Layout) {
        self.lanes.clear();
        for lane in &layout.road.lanes {
            let dir = if lane.dir >= 0 { 1.0 } else { -1.0 };
            let lo = lane.start.min(lane.end);
            let hi = lane.start.max(lane.end);
            // The entry is always the upstream end in the driving direction.
            let entry = if dir > 0.0 { lo } else { hi };
            let len = (hi - lo).abs();
            if !len.is_finite() || len <= 0.5 || !entry.is_finite() || !lane.coord.is_finite() {
                // Degenerate lane (zero length or garbage numbers).
                continue;
            }

            // Stop line: the one closest to the entry wins.
            let mut stop_t: Option<f32> = None;
            for sl in &layout.road.stop_lines {
                if sl.lane_id != lane.id {
                    continue;
                }
                let t = (sl.pos - entry) * dir;
                if !t.is_finite() || t > len + 0.5 {
                    // Behind the end of the lane: not a stop line of this lane.
                    continue;
                }
                let t = t.clamp(0.0, len);
                stop_t = Some(match stop_t {
                    Some(cur) => cur.min(t),
                    None => t,
                });
            }

            // Crosswalks this lane runs over.
            let mut crossings: Vec<Crossing> = Vec::new();
            for (pos, cw) in layout.road.crosswalks.iter().enumerate() {
                // A crosswalk is only crossed by traffic on the other axis.
                if cw.axis == lane.axis {
                    continue;
                }
                // `Peds::crosswalk_counts` is indexed by crosswalk id; fall
                // back to the position when the ids are not a dense range.
                let id = cw.id as usize;
                let id = if id < layout.road.crosswalks.len() { id } else { pos };
                let (perp0, perp1, near, far) = if lane.axis == AXIS_X {
                    (cw.z0, cw.z1, cw.x0, cw.x1)
                } else {
                    (cw.x0, cw.x1, cw.z0, cw.z1)
                };
                if !(perp0 <= lane.coord && lane.coord <= perp1) {
                    continue;
                }
                let (enter_axis, leave_axis) = if dir > 0.0 { (near, far) } else { (far, near) };
                let enter_t = (enter_axis - entry) * dir;
                let leave_t = (leave_axis - entry) * dir;
                if !enter_t.is_finite() || enter_t < -0.5 || enter_t > len + 0.5 {
                    continue;
                }
                crossings.push(Crossing {
                    id,
                    enter_t: enter_t.clamp(0.0, len),
                    leave_t: leave_t.clamp(0.0, len).max(enter_t.clamp(0.0, len)),
                });
            }
            crossings.sort_by(|a, b| a.enter_t.total_cmp(&b.enter_t));

            self.lanes.push(LaneRt {
                axis: lane.axis,
                coord: lane.coord,
                dir,
                entry,
                len,
                speed: lane_speed(lane.id, lane.axis),
                stop_t,
                crossings,
            });
        }
    }

    /// Advance the signal cycle.
    fn advance_phase(&mut self, dt: f32) {
        self.phase_time += dt;
        let mut guard = 0;
        while self.phase_time >= PHASE_DUR[self.phase as usize] && guard < 8 {
            self.phase_time -= PHASE_DUR[self.phase as usize];
            self.phase = (self.phase + 1) % 6;
            guard += 1;
        }
        if self.phase_time > PHASE_DUR[self.phase as usize] {
            self.phase_time = 0.0;
        }
    }

    /// Seconds until `phase` starts.
    fn time_to_phase(&self, phase: u8) -> f32 {
        let mut total = (PHASE_DUR[self.phase as usize] - self.phase_time).max(0.0);
        let mut p = (self.phase + 1) % 6;
        let mut guard = 0;
        while p != phase && guard < 8 {
            total += PHASE_DUR[p as usize];
            p = (p + 1) % 6;
            guard += 1;
        }
        total
    }

    /// Refresh the per light signal values (layout order).
    fn refresh_signals(&mut self) {
        let light_axes = &self.light_axes;
        let phase = self.phase;
        for (i, axis) in light_axes.iter().enumerate() {
            let state = match *axis {
                AXIS_X => match phase {
                    PHASE_MAIN_GREEN => SIGNAL_GREEN,
                    PHASE_MAIN_YELLOW => SIGNAL_YELLOW,
                    _ => SIGNAL_RED,
                },
                AXIS_Z => match phase {
                    PHASE_CROSS_GREEN => SIGNAL_GREEN,
                    PHASE_CROSS_YELLOW => SIGNAL_YELLOW,
                    _ => SIGNAL_RED,
                },
                _ => SIGNAL_RED,
            };
            if let Some(slot) = self.signals.get_mut(i) {
                *slot = state as f32;
            }
        }
    }

    /// Spawn cars until the fleet reaches `target`.
    fn update_spawn(&mut self, dt: f32, target: usize) {
        if target == 0 || self.cars.len() >= target || self.lanes.is_empty() {
            self.spawn_credit = 0.0;
            return;
        }
        let deficit = (target - self.cars.len()) as f32 / target as f32;
        let rate = SPAWN_RATE_MIN + (SPAWN_RATE_MAX - SPAWN_RATE_MIN) * deficit;
        self.spawn_credit = (self.spawn_credit + dt * rate).min(4.0);

        while self.spawn_credit >= 1.0 && self.cars.len() < target && self.cars.len() < MAX_CARS {
            if !self.spawn_one() {
                break;
            }
            self.spawn_credit -= 1.0;
        }
    }

    /// Try to add a single car at the entry of a free lane.
    fn spawn_one(&mut self) -> bool {
        if self.lanes.is_empty() {
            return false;
        }
        let kind = self.pick_kind();
        let (length, width, height) = kind_dims(kind);
        for _ in 0..6 {
            let Some(idx) = self.pick_lane() else { return false };
            if !self.entry_is_clear(idx, length) {
                continue;
            }
            let lane = match self.lanes.get(idx) {
                Some(l) => l,
                None => return false,
            };
            let v0 = (lane.speed + self.rng.range_f32(-0.8, 0.8)).clamp(SPEED_MIN, SPEED_MAX);
            let tint = self.rng.range_u32(0, 6) as u8;
            let speed = v0 * self.rng.range_f32(0.55, 0.85);
            self.cars.push(Car {
                lane: idx as u32,
                t: 0.0,
                speed,
                length,
                width,
                height,
                kind,
                tint,
                v0,
                acc: 0.0,
                brake: 0.0,
            });
            return true;
        }
        false
    }

    /// Pick a car kind (sedan / taxi / van / truck).
    fn pick_kind(&mut self) -> u8 {
        let r = self.rng.next_f32();
        if r < 0.40 {
            KIND_SEDAN
        } else if r < 0.68 {
            KIND_TAXI
        } else if r < 0.88 {
            KIND_VAN
        } else {
            KIND_TRUCK
        }
    }

    /// Pick a lane, weighted by its length (long lanes carry more traffic).
    fn pick_lane(&mut self) -> Option<usize> {
        let mut total = 0.0f32;
        for lane in &self.lanes {
            total += lane.len;
        }
        if !total.is_finite() || total <= 0.0 {
            return None;
        }
        let mut r = self.rng.next_f32() * total;
        for (i, lane) in self.lanes.iter().enumerate() {
            r -= lane.len;
            if r <= 0.0 {
                return Some(i);
            }
        }
        self.lanes.len().checked_sub(1)
    }

    /// True when a car of `length` fits at the entry of lane `idx`.
    fn entry_is_clear(&self, idx: usize, length: f32) -> bool {
        let mut closest_rear = f32::INFINITY;
        for car in &self.cars {
            if car.lane as usize != idx {
                continue;
            }
            let rear = car.t - car.length * 0.5;
            if rear < closest_rear {
                closest_rear = rear;
            }
        }
        if !closest_rear.is_finite() {
            return true;
        }
        closest_rear - length * 0.5 >= SPAWN_GAP
    }

    /// Remove surplus cars (density dropped) - the ones closest to their exit.
    fn trim_to_target(&mut self, target: usize) {
        if self.cars.len() <= target {
            return;
        }
        let excess = self.cars.len() - target;
        self.drop_flags.clear();
        self.drop_flags.resize(self.cars.len(), false);
        for _ in 0..excess {
            let mut best: Option<usize> = None;
            let mut best_t = f32::NEG_INFINITY;
            for (i, car) in self.cars.iter().enumerate() {
                if self.drop_flags[i] {
                    continue;
                }
                if best.is_none() || car.t > best_t {
                    best = Some(i);
                    best_t = car.t;
                }
            }
            if let Some(i) = best {
                self.drop_flags[i] = true;
            }
        }
        let flags = &self.drop_flags;
        let mut index = 0usize;
        self.cars.retain(|_| {
            let keep = !flags[index];
            index += 1;
            keep
        });
    }

    /// Advance every car by `dt`.
    fn step_cars(&mut self, dt: f32, peds: &Peds) {
        let counts = peds.crosswalk_counts();
        let state_main = self.signal_state(AXIS_X);
        let state_cross = self.signal_state(AXIS_Z);
        // Remaining yellow time per axis: a car may only run a yellow light if
        // it can still reach the stop line before the signal turns red.
        let yellow_left_main = if self.phase == PHASE_MAIN_YELLOW {
            (PHASE_DUR[PHASE_MAIN_YELLOW as usize] - self.phase_time).max(0.0)
        } else {
            0.0
        };
        let yellow_left_cross = if self.phase == PHASE_CROSS_YELLOW {
            (PHASE_DUR[PHASE_CROSS_YELLOW as usize] - self.phase_time).max(0.0)
        } else {
            0.0
        };

        self.scratch.clear();
        let n = self.cars.len();
        for i in 0..n {
            let car = match self.cars.get(i) {
                Some(c) => c,
                None => {
                    self.scratch.push(CarState::default());
                    continue;
                }
            };
            let Some(lane) = self.lanes.get(car.lane as usize) else {
                self.scratch.push(CarState::default());
                continue;
            };

            // --- the car in front ---------------------------------------
            let mut leader: Option<usize> = None;
            for j in 0..n {
                if j == i {
                    continue;
                }
                let Some(other) = self.cars.get(j) else { continue };
                if other.lane != car.lane || other.t <= car.t {
                    continue;
                }
                match leader {
                    Some(l) => {
                        let cur = self.cars[l].t;
                        if other.t < cur {
                            leader = Some(j);
                        }
                    }
                    None => leader = Some(j),
                }
            }

            let front = car.t + car.length * 0.5;
            let v = car.speed;
            let v0 = car.v0;

            // --- obstacles: stop line and occupied crosswalks -----------
            let axis_state = if lane.axis == AXIS_Z { state_cross } else { state_main };
            let mut obstacle: Option<f32> = None;
            if let Some(stop_t) = lane.stop_t
                && front <= stop_t + 0.02
            {
                let must_stop = match axis_state {
                    SIGNAL_RED => true,
                    SIGNAL_YELLOW => {
                        // Stop when the car can still brake comfortably.
                        let d = (stop_t - front).max(0.05);
                        let a_req = v * v / (2.0 * d);
                        if a_req <= YELLOW_BRAKE_LIMIT {
                            true
                        } else {
                            // Too late to stop comfortably: running the yellow is
                            // only allowed while the line can still be reached
                            // before the signal turns red, otherwise the car
                            // would cross during the all-red clearance phase.
                            let left = if lane.axis == AXIS_Z {
                                yellow_left_cross
                            } else {
                                yellow_left_main
                            };
                            let t_need = d / v.max(0.5);
                            t_need > left
                        }
                    }
                    _ => false,
                };
                if must_stop {
                    obstacle = Some(stop_t);
                }
            }
            for crossing in &lane.crossings {
                if crossing.id >= counts.len() {
                    continue;
                }
                if counts[crossing.id] == 0 {
                    continue;
                }
                // Cars that already entered the crosswalk keep going.
                if car.t > crossing.enter_t {
                    continue;
                }
                if front < crossing.enter_t + 0.02 {
                    obstacle = Some(match obstacle {
                        Some(cur) => cur.min(crossing.enter_t),
                        None => crossing.enter_t,
                    });
                }
            }

            // --- IDM ----------------------------------------------------
            let mut acc = IDM_LEADER.accel(v, v0, None, 0.0);
            if let Some(l) = leader
                && let Some(other) = self.cars.get(l)
            {
                let gap = (other.t - other.length * 0.5) - front;
                acc = acc.min(IDM_LEADER.accel(v, v0, Some(gap), other.speed));
            }
            if let Some(obs) = obstacle {
                let gap = obs - front;
                acc = acc.min(IDM_STATIC.accel(v, v0, Some(gap), 0.0));
                // Emergency brake when the obstacle cannot be reached in time.
                let v_stop = (2.0 * IDM_B_MAX * gap.max(0.0)).sqrt();
                if v > v_stop {
                    acc = acc.min(-IDM_B_MAX);
                }
            }

            // --- integrate ----------------------------------------------
            let mut speed = (v + acc * dt).max(0.0);
            let mut t = car.t + speed * dt;

            // Hard limits: never overlap the car in front, never pass an
            // obstacle that must be respected.
            if let Some(l) = leader
                && let Some(other) = self.cars.get(l)
            {
                let limit = other.t - other.length * 0.5 - car.length * 0.5;
                if t > limit {
                    t = limit;
                    speed = speed.min(other.speed.max(0.0));
                }
            }
            if let Some(obs) = obstacle {
                let limit = obs - car.length * 0.5;
                if t > limit {
                    t = limit;
                    speed = 0.0;
                }
            }

            let decel = v - speed;
            let blocked = leader.is_some() || obstacle.is_some();
            let brake = if decel > 0.4 || (speed < 0.3 && blocked) { 1.0 } else { 0.0 };

            self.scratch.push(CarState { t, speed, acc, brake });
        }

        for (i, st) in self.scratch.iter().enumerate() {
            if let Some(car) = self.cars.get_mut(i) {
                car.t = st.t;
                car.speed = st.speed;
                car.acc = st.acc;
                car.brake = st.brake;
            }
        }
    }

    /// Drop cars that left the block.
    fn cull_cars(&mut self) {
        let lanes = &self.lanes;
        self.cars.retain(|car| match lanes.get(car.lane as usize) {
            Some(lane) => car.t <= lane.len,
            None => false,
        });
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

/// Number of cars that should be visible for a given density.
///
/// `0.05` -> ~4 cars, `1.0` -> ~48 cars, `0` -> no cars at all.
fn target_car_count(density: f32) -> usize {
    if density <= 0.0 {
        return 0;
    }
    let count = if density < 0.05 {
        4.0 * (density / 0.05)
    } else {
        4.0 + 44.0 * ((density - 0.05) / 0.95)
    };
    (count.round() as usize).min(MAX_CARS)
}

/// Nominal speed of a lane (m/s), derived from the lane id so it is stable.
fn lane_speed(id: u32, axis: u8) -> f32 {
    // Cheap deterministic hash -> [0, 1).
    let mut h = id.wrapping_mul(0x9E37_79B9) ^ 0x5BF0_3635;
    h ^= h >> 15;
    h = h.wrapping_mul(0x2545_F491);
    h ^= h >> 13;
    let f = (h & 0x00FF_FFFF) as f32 / 16_777_216.0;
    let (lo, hi) = if axis == AXIS_Z { (SPEED_MIN, 11.5) } else { (10.0, SPEED_MAX) };
    lo + (hi - lo) * f
}

/// Nominal body dimensions of a car kind: (length, width, height).
fn kind_dims(kind: u8) -> (f32, f32, f32) {
    match kind {
        KIND_VAN => (5.0, 2.0, 2.0),
        KIND_TRUCK => (7.5, 2.4, 3.0),
        KIND_TAXI => (4.3, 1.8, 1.4),
        _ => (4.3, 1.8, 1.4),
    }
}
