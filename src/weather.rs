//! Time-of-day / weather state machine, rain (and snow) particles, water ripples.
//!
//! Owned by the weather agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::rng::Rng;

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
            day_length: 180.0,
            weather: WEATHER_CLEAR,
            auto_weather: false,
            weather_timer: 60.0,
            rain: 0.0,
            snow: 0.0,
            fog: 0.0,
            cloud: 0.0,
            wind: 0.2,
            wetness: 0.0,
            sim_time: 0.0,
            rng: Rng::new(seed ^ 0x5EED_0001),
        }
    }

    pub fn update(&mut self, dt: f32) {
        self.sim_time += dt;
        if self.auto_cycle {
            self.time_of_day = (self.time_of_day + dt * 24.0 / self.day_length).rem_euclid(24.0);
        }
        if self.auto_weather {
            self.weather_timer -= dt;
            if self.weather_timer <= 0.0 {
                self.weather = self.rng.range_u32(0, WEATHER_KIND_COUNT);
                self.weather_timer = self.rng.range_f32(45.0, 90.0);
            }
        }
        let (t_rain, t_snow, t_fog, t_cloud) = match self.weather {
            WEATHER_RAIN => (0.7, 0.0, 0.25, 0.8),
            WEATHER_FOG => (0.0, 0.0, 0.9, 0.6),
            WEATHER_SNOW => (0.0, 0.8, 0.3, 0.7),
            WEATHER_STORM => (1.0, 0.0, 0.35, 1.0),
            _ => (0.0, 0.0, 0.0, 0.1),
        };
        let k = (dt * 0.35).clamp(0.0, 1.0);
        self.rain += (t_rain - self.rain) * k;
        self.snow += (t_snow - self.snow) * k;
        self.fog += (t_fog - self.fog) * k;
        self.cloud += (t_cloud - self.cloud) * k;
        // ground dries slowly, gets wet quickly
        let wet_target = self.rain.max(self.snow * 0.6);
        let wk = if wet_target > self.wetness { dt * 0.5 } else { dt * 0.08 };
        self.wetness += (wet_target - self.wetness) * wk.clamp(0.0, 1.0);
    }

    pub fn state(&self) -> EnvState {
        let t = self.time_of_day;
        // sun elevation proxy: 1 at noon, 0 at night, smooth at dusk/dawn
        let sun = ((t - 6.0) / 12.0 * std::f32::consts::PI).sin();
        let day_factor = ((sun + 0.15) / 0.5).clamp(0.0, 1.0);
        let night = 1.0 - day_factor;
        let hour_peak = |centre: f32| -> f32 {
            let d = ((t - centre + 12.0).rem_euclid(24.0) - 12.0).abs();
            (1.0 - d / 3.0).clamp(0.0, 1.0)
        };
        EnvState {
            time_of_day: t,
            day_factor,
            neon_level: (night * 1.05).clamp(0.0, 1.0),
            window_lit: (0.12 + night * 0.6 + hour_peak(21.0) * 0.2).clamp(0.0, 1.0),
            traffic_density: (0.25 + hour_peak(8.0) * 0.6 + hour_peak(18.5) * 0.65 + night * 0.1)
                .clamp(0.05, 1.0),
            rain: self.rain,
            wetness: self.wetness,
            fog: self.fog,
            wind: self.wind,
            snow: self.snow,
            lightning: 0.0,
            cloud: self.cloud,
            water_amp: (0.6 + self.wind * 0.6 + self.rain * 0.6).clamp(0.0, 2.0),
            street_light: (night * 1.1).clamp(0.0, 1.0),
            ped_density: (0.2 + hour_peak(13.0) * 0.5 + hour_peak(20.0) * 0.6 - self.rain * 0.35)
                .clamp(0.05, 1.0),
            sim_time: self.sim_time,
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        let s = self.state();
        out.clear();
        out.push(s.time_of_day);
        out.push(s.day_factor);
        out.push(s.neon_level);
        out.push(s.window_lit);
        out.push(s.traffic_density);
        out.push(s.rain);
        out.push(s.wetness);
        out.push(s.fog);
        out.push(s.wind);
        out.push(s.snow);
        out.push(s.lightning);
        out.push(s.cloud);
        out.push(s.water_amp);
        out.push(s.street_light);
        out.push(s.ped_density);
        out.push(s.sim_time);
        debug_assert_eq!(out.len(), ENV_STRIDE);
    }

    pub fn set_time(&mut self, hours: f32) {
        self.time_of_day = hours.rem_euclid(24.0);
    }

    pub fn set_auto_cycle(&mut self, on: bool) {
        self.auto_cycle = on;
    }

    pub fn set_weather(&mut self, kind: u32) {
        self.weather = kind.min(WEATHER_KIND_COUNT - 1);
        self.weather_timer = 60.0;
    }

    pub fn set_auto_weather(&mut self, on: bool) {
        self.auto_weather = on;
    }

    pub fn weather_kind(&self) -> u32 {
        self.weather
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Env::new(seed);
    }
}

/// Rain / snow particles in a box that follows the camera focus point.
pub struct Rain {
    focus: [f32; 3],
    rng: Rng,
    /// x, y, z, len, alpha per particle (RAIN_STRIDE).
    data: Vec<f32>,
    count: usize,
}

impl Rain {
    pub const HALF_X: f32 = 45.0;
    pub const HALF_Z: f32 = 45.0;
    pub const TOP: f32 = 38.0;

    pub fn new(seed: u32) -> Self {
        Rain { focus: [0.0, 0.0, 20.0], rng: Rng::new(seed ^ 0x5EED_0002), data: Vec::new(), count: 0 }
    }

    /// Centre of the particle volume; call every frame with the camera target.
    pub fn set_focus(&mut self, x: f32, y: f32, z: f32) {
        self.focus = [x, y, z];
    }

    pub fn update(&mut self, dt: f32, env: &EnvState) {
        let intensity = env.rain.max(env.snow);
        let want = ((intensity * MAX_RAIN as f32) as usize).min(MAX_RAIN);
        while self.count < want {
            let i = self.count * RAIN_STRIDE;
            self.data.resize(i + RAIN_STRIDE, 0.0);
            self.data[i + RAIN_X] = self.focus[0] + self.rng.range_f32(-Self::HALF_X, Self::HALF_X);
            self.data[i + RAIN_Y] = self.rng.range_f32(0.0, Self::TOP);
            self.data[i + RAIN_Z] = self.focus[2] + self.rng.range_f32(-Self::HALF_Z, Self::HALF_Z);
            self.data[i + RAIN_LEN] = 1.0;
            self.data[i + RAIN_ALPHA] = 1.0;
            self.count += 1;
        }
        if self.count > want {
            self.count = want;
            self.data.truncate(self.count * RAIN_STRIDE);
        }
        let snow = env.snow > env.rain;
        let speed = if snow { 2.2 } else { 22.0 };
        let len = if snow { 0.12 } else { 1.1 };
        let alpha = if snow { 0.9 } else { 0.55 };
        for p in 0..self.count {
            let i = p * RAIN_STRIDE;
            self.data[i + RAIN_Y] -= speed * dt;
            self.data[i + RAIN_X] += env.wind * 2.0 * dt;
            if self.data[i + RAIN_Y] < 0.0 {
                self.data[i + RAIN_Y] += Self::TOP;
                self.data[i + RAIN_X] = self.focus[0] + self.rng.range_f32(-Self::HALF_X, Self::HALF_X);
                self.data[i + RAIN_Z] = self.focus[2] + self.rng.range_f32(-Self::HALF_Z, Self::HALF_Z);
            }
            self.data[i + RAIN_LEN] = len;
            self.data[i + RAIN_ALPHA] = alpha;
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.data[..self.count * RAIN_STRIDE]);
    }

    pub fn count(&self) -> usize {
        self.count
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Rain::new(seed);
    }
}

/// Interactive + rain-driven ripples on the canal surface.
pub struct Water {
    /// x, z, age, strength per ripple (RIPPLE_STRIDE).
    data: Vec<f32>,
    rng: Rng,
}

impl Water {
    pub fn new(seed: u32) -> Self {
        Water { data: Vec::new(), rng: Rng::new(seed ^ 0x5EED_0003) }
    }

    pub fn add_ripple(&mut self, x: f32, z: f32, strength: f32) {
        if self.data.len() / RIPPLE_STRIDE >= MAX_RIPPLES {
            self.data.drain(0..RIPPLE_STRIDE);
        }
        self.data.push(x);
        self.data.push(z);
        self.data.push(0.0);
        self.data.push(strength.clamp(0.0, 1.0));
    }

    pub fn update(&mut self, dt: f32, env: &EnvState) {
        let mut i = 0;
        while i < self.data.len() {
            self.data[i + RIPPLE_AGE] += dt;
            if self.data[i + RIPPLE_AGE] > 6.0 {
                self.data.drain(i..i + RIPPLE_STRIDE);
            } else {
                i += RIPPLE_STRIDE;
            }
        }
        // rain drops keep the surface alive
        if env.rain > 0.05 && self.rng.chance(env.rain * dt * 6.0) {
            let x = self.rng.range_f32(-80.0, 80.0);
            let z = self.rng.range_f32(12.0, 34.0);
            self.add_ripple(x, z, 0.35);
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.data);
    }

    pub fn count(&self) -> usize {
        self.data.len() / RIPPLE_STRIDE
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Water::new(seed);
    }
}
