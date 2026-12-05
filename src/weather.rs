//! Time-of-day / weather state machine, rain (and snow) particles, water ripples.
//!
//! Owned by the weather agent. The public API below is part of the contract
//! (`docs/CONTRACT.md`) - the signatures of the existing items must not change.
//!
//! Three parts live in this file:
//!
//! * [`Env`]   - 24 h clock, smooth day/night curves, weather state machine, wetness.
//! * [`Rain`]  - rain / snow particles inside a box that follows the camera focus.
//! * [`Water`] - canal ripples (click driven + rain driven).
//!
//! All randomness comes from the internal [`Rng`] instances, so the same seed
//! always produces the same stream. Nothing here panics: every index access is
//! bounds checked and every division is protected.

use crate::consts::*;
use crate::rng::Rng;

// ---------------------------------------------------------------------------
// tuning constants
// ---------------------------------------------------------------------------

/// Largest step accepted by the update functions (matches `World::MAX_DT`).
const MAX_STEP: f32 = 0.1;

/// Real-time seconds for one full 24 h cycle while `auto_cycle` is on.
pub const DAY_LENGTH_SECONDS: f32 = 180.0;

/// Seconds a ripple lives before it is dropped from the buffer.
pub const RIPPLE_LIFE: f32 = 6.0;

/// Half width of the band (around the focus point) where rain ripples spawn.
pub const RIPPLE_BAND_X: f32 = 60.0;

/// Half depth of the band (around the focus point) where rain ripples spawn.
pub const RIPPLE_BAND_Z: f32 = 30.0;

/// Rain drops per second (at rain intensity 1) that spawn a canal ripple.
const RAIN_RIPPLE_RATE: f32 = 6.0;

/// Free slots kept in the ripple buffer so a click ripple is not pushed out
/// by the rain drops immediately.
const RESERVED_RIPPLE_SLOTS: usize = 2;

/// Fall speed of a rain streak, metres per second.
const RAIN_FALL_SPEED: f32 = 20.0;

/// Fall speed of a snow flake, metres per second.
const SNOW_FALL_SPEED: f32 = 1.8;

/// Length of a rain streak, metres.
const RAIN_STREAK_LEN: f32 = 1.0;

/// Length of a snow flake, metres (tiny).
const SNOW_STREAK_LEN: f32 = 0.06;

/// Opacity of a rain streak.
const RAIN_STREAK_ALPHA: f32 = 0.55;

/// Opacity of a snow flake.
const SNOW_STREAK_ALPHA: f32 = 0.85;

/// Horizontal drift speed per unit of `wind`, metres per second.
const WIND_DRIFT_X: f32 = 6.0;

/// Lateral drift speed per unit of `wind`, metres per second.
const WIND_DRIFT_Z: f32 = 2.0;

/// Easing time constants (seconds) of the weather state machine.
const TAU_RAIN_RISE: f32 = 1.2;
const TAU_RAIN_FALL: f32 = 2.5;
const TAU_SNOW_RISE: f32 = 1.6;
const TAU_SNOW_FALL: f32 = 3.0;
const TAU_FOG_RISE: f32 = 3.0;
const TAU_FOG_FALL: f32 = 4.0;
const TAU_CLOUD: f32 = 4.0;
const TAU_WIND: f32 = 3.0;
const TAU_WET_RISE: f32 = 2.0;
const TAU_WET_DRY: f32 = 30.0;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// Clamp a time step into the safe range; NaN becomes 0.
fn sanitize_dt(dt: f32) -> f32 {
    if dt.is_finite() {
        dt.clamp(0.0, MAX_STEP)
    } else {
        0.0
    }
}

/// Exponential approach of `current` towards `target` with time constant `tau`.
fn approach(current: f32, target: f32, dt: f32, tau: f32) -> f32 {
    if tau <= 0.0 {
        return target;
    }
    let k = 1.0 - (-dt / tau).exp();
    current + (target - current) * k
}

/// Approach `target`, using a different time constant for rising and falling.
fn approach_bi(current: f32, target: f32, dt: f32, tau_up: f32, tau_down: f32) -> f32 {
    let tau = if target > current { tau_up } else { tau_down };
    approach(current, target, dt, tau)
}

/// Periodic piecewise-smoothstep curve through `(hour, value)` keyframes.
///
/// The curve is continuous (and C1) everywhere, including at the 24 h wrap,
/// so dragging the time slider never produces a jump.
fn curve(t: f32, keys: &[(f32, f32)]) -> f32 {
    let n = keys.len();
    if n == 0 {
        return 0.0;
    }
    if n == 1 {
        return keys[0].1;
    }
    let tt = t.rem_euclid(24.0);
    let mut i = 0usize;
    while i + 1 < n && keys[i + 1].0 <= tt {
        i += 1;
    }
    let (h0, v0) = keys[i];
    let (h1, v1) = if i + 1 < n { keys[i + 1] } else { (24.0, keys[0].1) };
    let span = h1 - h0;
    if span <= f32::EPSILON {
        return v0;
    }
    let u = ((tt - h0) / span).clamp(0.0, 1.0);
    let s = u * u * (3.0 - 2.0 * u);
    v0 + (v1 - v0) * s
}

/// dayFactor: 0 = night, 1 = full day; dawn ramp around 06:00, dusk around 18:30.
const DAY_KEYS: &[(f32, f32)] = &[
    (0.0, 0.0),
    (5.0, 0.0),
    (7.0, 1.0),
    (17.0, 1.0),
    (20.0, 0.0),
];

/// neonLevel: peaks at night, ~0.15 at noon, never fully dark.
const NEON_KEYS: &[(f32, f32)] = &[
    (0.0, 1.0),
    (4.5, 0.92),
    (6.5, 0.62),
    (8.5, 0.20),
    (12.0, 0.15),
    (16.0, 0.16),
    (17.5, 0.42),
    (19.5, 0.92),
    (21.5, 1.0),
];

/// windowLit: high in the evening, low around 03:00, small during the day.
const WINDOW_KEYS: &[(f32, f32)] = &[
    (0.0, 0.30),
    (3.0, 0.12),
    (6.0, 0.10),
    (12.0, 0.14),
    (17.0, 0.24),
    (19.0, 0.66),
    (21.0, 0.88),
    (23.0, 0.70),
];

/// trafficDensity: rush hours around 08:00 and 18:30, quiet around 03:00.
const TRAFFIC_KEYS: &[(f32, f32)] = &[
    (0.0, 0.24),
    (3.0, 0.08),
    (6.0, 0.34),
    (8.0, 0.92),
    (11.0, 0.56),
    (13.0, 0.62),
    (17.0, 0.74),
    (18.5, 0.95),
    (20.0, 0.58),
    (22.0, 0.38),
];

/// pedDensity: busy around midday and in the evening, quiet at night.
const PED_KEYS: &[(f32, f32)] = &[
    (0.0, 0.28),
    (3.0, 0.10),
    (6.0, 0.26),
    (9.0, 0.58),
    (12.0, 0.86),
    (15.0, 0.74),
    (18.0, 0.80),
    (20.0, 0.90),
    (22.0, 0.56),
];

/// streetLight: automatic lamp level, on at night, off during the day.
const STREET_LIGHT_KEYS: &[(f32, f32)] = &[
    (0.0, 1.0),
    (5.5, 1.0),
    (7.0, 0.55),
    (8.5, 0.10),
    (9.5, 0.0),
    (16.5, 0.0),
    (17.5, 0.30),
    (19.0, 0.85),
    (20.5, 1.0),
];

/// Target values of one weather kind.
#[derive(Clone, Copy, Debug)]
struct WeatherProfile {
    rain: f32,
    snow: f32,
    fog: f32,
    cloud: f32,
    wind: f32,
}

impl WeatherProfile {
    const CLEAR: WeatherProfile =
        WeatherProfile { rain: 0.0, snow: 0.0, fog: 0.0, cloud: 0.12, wind: 0.10 };
}

/// Target values for a weather kind (unknown kinds fall back to CLEAR).
fn profile(kind: u32) -> WeatherProfile {
    match kind {
        WEATHER_RAIN => WeatherProfile {
            rain: 0.75,
            snow: 0.0,
            fog: 0.30,
            cloud: 0.85,
            wind: 0.35,
        },
        WEATHER_FOG => WeatherProfile {
            rain: 0.0,
            snow: 0.0,
            fog: 0.95,
            cloud: 0.70,
            wind: 0.05,
        },
        WEATHER_SNOW => WeatherProfile {
            rain: 0.0,
            snow: 0.85,
            fog: 0.35,
            cloud: 0.80,
            wind: 0.25,
        },
        WEATHER_STORM => WeatherProfile {
            rain: 1.0,
            snow: 0.0,
            fog: 0.45,
            cloud: 1.0,
            wind: 0.95,
        },
        _ => WeatherProfile::CLEAR,
    }
}

// ---------------------------------------------------------------------------
// Env
// ---------------------------------------------------------------------------

/// Snapshot of everything the renderer needs to know about the environment.
/// Field order in `Env::write` follows the `ENV_*` constants.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EnvState {
    pub time_of_day: f32,
    pub day_factor: f32,
    pub neon_level: f32,
    pub window_lit: f32,
    pub traffic_density: f32,
    pub rain: f32,
    pub wetness: f32,
    pub fog: f32,
    pub wind: f32,
    pub snow: f32,
    /// Filled in by `World` from `Events::lightning_flash()`.
    pub lightning: f32,
    pub cloud: f32,
    pub water_amp: f32,
    pub street_light: f32,
    pub ped_density: f32,
    pub sim_time: f32,
}

/// Time + weather state machine.
pub struct Env {
    time_of_day: f32,
    auto_cycle: bool,
    /// Real seconds for a full 24h cycle when `auto_cycle` is on.
    day_length: f32,
    weather: u32,
    auto_weather: bool,
    weather_timer: f32,
    rain: f32,
    snow: f32,
    fog: f32,
    cloud: f32,
    wind: f32,
    wetness: f32,
    sim_time: f32,
    rng: Rng,
}

impl Env {
    pub fn new(seed: u32) -> Self {
        Env {
            time_of_day: 21.0,
            auto_cycle: true,
            day_length: DAY_LENGTH_SECONDS,
            weather: WEATHER_CLEAR,
            auto_weather: false,
            weather_timer: 60.0,
            rain: 0.0,
            snow: 0.0,
            fog: 0.0,
            cloud: WeatherProfile::CLEAR.cloud,
            wind: WeatherProfile::CLEAR.wind,
            wetness: 0.0,
            sim_time: 0.0,
            rng: Rng::new(seed ^ 0x5EED_0001),
        }
    }

    pub fn update(&mut self, dt: f32) {
        let dt = sanitize_dt(dt);
        self.sim_time += dt;

        if self.auto_cycle {
            let step = dt * 24.0 / self.day_length.max(0.001);
            self.time_of_day = (self.time_of_day + step).rem_euclid(24.0);
        }

        if self.auto_weather {
            self.weather_timer -= dt;
            if self.weather_timer <= 0.0 {
                self.weather = self.roll_weather();
                self.weather_timer = self.rng.range_f32(45.0, 90.0);
            }
        }

        let p = profile(self.weather);
        self.rain = approach_bi(self.rain, p.rain, dt, TAU_RAIN_RISE, TAU_RAIN_FALL);
        self.snow = approach_bi(self.snow, p.snow, dt, TAU_SNOW_RISE, TAU_SNOW_FALL);
        self.fog = approach_bi(self.fog, p.fog, dt, TAU_FOG_RISE, TAU_FOG_FALL);
        self.cloud = approach(self.cloud, p.cloud, dt, TAU_CLOUD);
        self.wind = approach(self.wind, p.wind, dt, TAU_WIND);

        // The ground gets wet quickly and dries slowly, so the street stays
        // shiny for a while after the rain stopped.
        let wet_target = (self.rain * 1.15).max(self.snow * 0.55).clamp(0.0, 1.0);
        self.wetness = approach_bi(self.wetness, wet_target, dt, TAU_WET_RISE, TAU_WET_DRY);
    }

    pub fn state(&self) -> EnvState {
        let t = self.time_of_day;
        let day_factor = curve(t, DAY_KEYS).clamp(0.0, 1.0);

        // Heavy rain keeps people indoors, snow a little less so.
        let ped = (curve(t, PED_KEYS) - 0.38 * self.rain - 0.20 * self.snow - 0.10 * self.fog)
            .clamp(0.05, 1.0);

        let water_amp =
            (0.25 + 0.95 * self.wind + 0.65 * self.rain + 0.45 * self.snow).clamp(0.0, 2.0);

        EnvState {
            time_of_day: t,
            day_factor,
            neon_level: curve(t, NEON_KEYS).clamp(0.0, 1.0),
            window_lit: curve(t, WINDOW_KEYS).clamp(0.0, 1.0),
            traffic_density: curve(t, TRAFFIC_KEYS).clamp(0.05, 1.0),
            rain: self.rain.clamp(0.0, 1.0),
            wetness: self.wetness.clamp(0.0, 1.0),
            fog: self.fog.clamp(0.0, 1.0),
            wind: self.wind.clamp(0.0, 1.0),
            snow: self.snow.clamp(0.0, 1.0),
            lightning: 0.0,
            cloud: self.cloud.clamp(0.0, 1.0),
            water_amp,
            street_light: curve(t, STREET_LIGHT_KEYS).clamp(0.0, 1.0),
            ped_density: ped,
            sim_time: self.sim_time,
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        let s = self.state();
        // Filled through the ENV_* indices so the order can never drift.
        let mut slot = [0.0f32; ENV_STRIDE];
        slot[ENV_TIME_OF_DAY] = s.time_of_day;
        slot[ENV_DAY_FACTOR] = s.day_factor;
        slot[ENV_NEON_LEVEL] = s.neon_level;
        slot[ENV_WINDOW_LIT] = s.window_lit;
        slot[ENV_TRAFFIC_DENSITY] = s.traffic_density;
        slot[ENV_RAIN] = s.rain;
        slot[ENV_WETNESS] = s.wetness;
        slot[ENV_FOG] = s.fog;
        slot[ENV_WIND] = s.wind;
        slot[ENV_SNOW] = s.snow;
        slot[ENV_LIGHTNING] = s.lightning;
        slot[ENV_CLOUD] = s.cloud;
        slot[ENV_WATER_AMP] = s.water_amp;
        slot[ENV_STREET_LIGHT] = s.street_light;
        slot[ENV_PED_DENSITY] = s.ped_density;
        slot[ENV_SIM_TIME] = s.sim_time;
        out.clear();
        out.extend_from_slice(&slot);
        debug_assert_eq!(out.len(), ENV_STRIDE);
    }

    /// Jump the clock; the value wraps into `0..24`.
    pub fn set_time(&mut self, hours: f32) {
        if !hours.is_finite() {
            return;
        }
        self.time_of_day = hours.rem_euclid(24.0);
    }

    pub fn set_auto_cycle(&mut self, on: bool) {
        self.auto_cycle = on;
    }

    /// Switch the weather kind immediately; the values then ease towards the
    /// new targets. Unknown kinds are clamped into the valid range.
    pub fn set_weather(&mut self, kind: u32) {
        self.weather = kind.min(WEATHER_KIND_COUNT - 1);
        self.weather_timer = 60.0;
    }

    pub fn set_auto_weather(&mut self, on: bool) {
        self.auto_weather = on;
        if on {
            self.weather_timer = self.rng.range_f32(45.0, 90.0);
        }
    }

    pub fn weather_kind(&self) -> u32 {
        self.weather
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Env::new(seed);
    }

    /// Pick a new weather kind that is different from the current one.
    fn roll_weather(&mut self) -> u32 {
        let count = WEATHER_KIND_COUNT;
        if count < 2 {
            return self.weather;
        }
        let idx = self.rng.range_u32(0, count - 1);
        if idx >= self.weather { idx + 1 } else { idx }
    }
}

// ---------------------------------------------------------------------------
// Rain / snow
// ---------------------------------------------------------------------------

/// Rain / snow particles in a box that follows the camera focus point.
pub struct Rain {
    focus: [f32; 3],
    /// Half extent of the particle volume along X and Z (metres). Grows with
    /// the view distance so rain covers everything the camera can see.
    radius: f32,
    rng: Rng,
    /// x, y, z, len, alpha per particle (RAIN_STRIDE).
    data: Vec<f32>,
    count: usize,
}

impl Rain {
    /// Half width of the particle volume along X (metres).
    pub const HALF_X: f32 = 45.0;
    /// Half depth of the particle volume along Z (metres).
    pub const HALF_Z: f32 = 45.0;
    /// Height of the particle volume (metres, ground is y = 0). Tall enough to
    /// cover the rooftops and rooftop signs.
    pub const TOP: f32 = 46.0;
    /// Smallest / largest radius `set_radius` accepts.
    pub const RADIUS_MIN: f32 = 45.0;
    pub const RADIUS_MAX: f32 = 140.0;

    pub fn new(seed: u32) -> Self {
        Rain {
            focus: [0.0, 0.0, 20.0],
            radius: Self::HALF_X,
            rng: Rng::new(seed ^ 0x5EED_0002),
            data: Vec::new(),
            count: 0,
        }
    }

    /// Centre of the particle volume; call every frame with the camera target.
    ///
    /// The focus X/Z centre the box, the focus Y is accepted for API symmetry
    /// but the volume always spans the ground plane (y = 0 .. `TOP`).
    pub fn set_focus(&mut self, x: f32, y: f32, z: f32) {
        self.focus = [
            if x.is_finite() { x } else { 0.0 },
            if y.is_finite() { y } else { 0.0 },
            if z.is_finite() { z } else { 0.0 },
        ];
    }

    /// Half extent of the volume (clamped to `RADIUS_MIN..=RADIUS_MAX`).
    pub fn set_radius(&mut self, radius: f32) {
        let r = if radius.is_finite() { radius } else { Self::HALF_X };
        self.radius = r.clamp(Self::RADIUS_MIN, Self::RADIUS_MAX);
    }

    pub fn radius(&self) -> f32 {
        self.radius
    }

    pub fn update(&mut self, dt: f32, env: &EnvState) {
        let dt = sanitize_dt(dt);

        let intensity = env.rain.max(env.snow).clamp(0.0, 1.0);
        let want = ((intensity * MAX_RAIN as f32).round() as usize).min(MAX_RAIN);

        while self.count < want {
            self.spawn(self.count);
            self.count += 1;
        }
        if self.count > want {
            self.count = want;
            self.data.truncate(self.count * RAIN_STRIDE);
        }

        // Blend the rain / snow look so a weather change never pops.
        let total = env.rain.max(0.0) + env.snow.max(0.0);
        let snow_mix = if total > 0.0 { (env.snow / total).clamp(0.0, 1.0) } else { 0.0 };
        let fall =
            RAIN_FALL_SPEED + (SNOW_FALL_SPEED - RAIN_FALL_SPEED) * snow_mix;
        let len = RAIN_STREAK_LEN + (SNOW_STREAK_LEN - RAIN_STREAK_LEN) * snow_mix;
        let alpha = RAIN_STREAK_ALPHA + (SNOW_STREAK_ALPHA - RAIN_STREAK_ALPHA) * snow_mix;
        let drift_x = env.wind.clamp(0.0, 1.0) * WIND_DRIFT_X;
        let drift_z = env.wind.clamp(0.0, 1.0) * WIND_DRIFT_Z;

        let min_x = self.focus[0] - self.radius;
        let span_x = self.radius * 2.0;
        let min_z = self.focus[2] - self.radius;
        let span_z = self.radius * 2.0;

        for p in 0..self.count {
            let i = p * RAIN_STRIDE;
            let mut x = self.data[i + RAIN_X] + drift_x * dt;
            let mut y = self.data[i + RAIN_Y] - fall * dt;
            let mut z = self.data[i + RAIN_Z] + drift_z * dt;

            // Wrap horizontally so the particle never leaves the volume.
            if x < min_x || x > min_x + span_x {
                x = min_x + (x - min_x).rem_euclid(span_x);
            }
            if z < min_z || z > min_z + span_z {
                z = min_z + (z - min_z).rem_euclid(span_z);
            }

            if y < 0.0 {
                // Hit the ground: re-randomise the particle on the top face.
                y = Self::TOP - self.rng.range_f32(0.0, 1.5);
                x = self.focus[0] + self.rng.range_f32(-self.radius, self.radius);
                z = self.focus[2] + self.rng.range_f32(-self.radius, self.radius);
            }

            self.data[i + RAIN_X] = x;
            self.data[i + RAIN_Y] = y;
            self.data[i + RAIN_Z] = z;
            self.data[i + RAIN_LEN] = len;
            self.data[i + RAIN_ALPHA] = alpha;
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        let end = (self.count * RAIN_STRIDE).min(self.data.len());
        out.extend_from_slice(&self.data[..end]);
    }

    pub fn count(&self) -> usize {
        self.count
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Rain::new(seed);
    }

    /// Create one particle at a random place inside the volume.
    fn spawn(&mut self, index: usize) {
        let i = index * RAIN_STRIDE;
        self.data.resize(i + RAIN_STRIDE, 0.0);
        self.data[i + RAIN_X] = self.focus[0] + self.rng.range_f32(-self.radius, self.radius);
        self.data[i + RAIN_Y] = self.rng.range_f32(0.0, Self::TOP);
        self.data[i + RAIN_Z] = self.focus[2] + self.rng.range_f32(-self.radius, self.radius);
        self.data[i + RAIN_LEN] = RAIN_STREAK_LEN;
        self.data[i + RAIN_ALPHA] = RAIN_STREAK_ALPHA;
    }
}

// ---------------------------------------------------------------------------
// Water
// ---------------------------------------------------------------------------

/// Interactive + rain-driven ripples on the canal surface.
pub struct Water {
    /// x, z, age, strength per ripple (RIPPLE_STRIDE); strength is the raw
    /// value, the renderer receives the faded one.
    data: Vec<f32>,
    rng: Rng,
    /// Centre of the band where rain ripples spawn (x, z).
    focus: [f32; 2],
    /// Accumulator for the rain-drop spawn rate.
    drop_acc: f32,
}

impl Water {
    pub fn new(seed: u32) -> Self {
        Water {
            data: Vec::new(),
            rng: Rng::new(seed ^ 0x5EED_0003),
            focus: [0.0, 24.0],
            drop_acc: 0.0,
        }
    }

    /// Centre of the band where rain driven ripples appear.
    ///
    /// Additive helper: `World::set_view_focus` should forward the camera
    /// target here so the drops follow the view.
    pub fn set_focus(&mut self, x: f32, z: f32) {
        self.focus = [
            if x.is_finite() { x } else { 0.0 },
            if z.is_finite() { z } else { 24.0 },
        ];
    }

    /// Add one ripple; the strength is clamped to `0..1` and the oldest ripple
    /// is dropped when the buffer is full.
    pub fn add_ripple(&mut self, x: f32, z: f32, strength: f32) {
        if !x.is_finite() || !z.is_finite() {
            return;
        }
        let s = if strength.is_finite() { strength.clamp(0.0, 1.0) } else { 0.0 };
        if self.data.len() / RIPPLE_STRIDE >= MAX_RIPPLES {
            self.data.drain(0..RIPPLE_STRIDE);
        }
        self.data.push(x);
        self.data.push(z);
        self.data.push(0.0);
        self.data.push(s);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState) {
        let dt = sanitize_dt(dt);

        // Age the ripples and drop the expired ones.
        let mut i = 0usize;
        while i + RIPPLE_STRIDE <= self.data.len() {
            let age = self.data[i + RIPPLE_AGE] + dt;
            self.data[i + RIPPLE_AGE] = age;
            if age >= RIPPLE_LIFE {
                self.data.drain(i..i + RIPPLE_STRIDE);
            } else {
                i += RIPPLE_STRIDE;
            }
        }

        // Rain drops keep the surface alive, but leave room for click ripples.
        let rain = env.rain.clamp(0.0, 1.0);
        if rain > 0.01 && self.count() < MAX_RIPPLES - RESERVED_RIPPLE_SLOTS {
            self.drop_acc += rain * dt * RAIN_RIPPLE_RATE;
            let mut guard = 0u32;
            while self.drop_acc >= 1.0 && guard < 32 {
                self.drop_acc -= 1.0;
                guard += 1;
                let x = self.focus[0] + self.rng.range_f32(-RIPPLE_BAND_X, RIPPLE_BAND_X);
                let z = self.focus[1] + self.rng.range_f32(-RIPPLE_BAND_Z, RIPPLE_BAND_Z);
                let s = self.rng.range_f32(0.10, 0.28);
                self.add_ripple(x, z, s);
            }
            if self.drop_acc > 4.0 {
                self.drop_acc = 4.0;
            }
        } else {
            self.drop_acc = 0.0;
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        let n = self.data.len() / RIPPLE_STRIDE;
        for r in 0..n {
            let i = r * RIPPLE_STRIDE;
            let age = self.data[i + RIPPLE_AGE];
            let strength = (self.data[i + RIPPLE_STRENGTH] * ripple_fade(age)).clamp(0.0, 1.0);
            out.push(self.data[i + RIPPLE_X]);
            out.push(self.data[i + RIPPLE_Z]);
            out.push(age);
            out.push(strength);
        }
    }

    pub fn count(&self) -> usize {
        self.data.len() / RIPPLE_STRIDE
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Water::new(seed);
    }
}

/// Fade applied to the ripple strength, quadratic ease-out over its lifetime.
fn ripple_fade(age: f32) -> f32 {
    let f = (1.0 - age / RIPPLE_LIFE).clamp(0.0, 1.0);
    f * f
}
