//! Aggregate simulation state: owns every module and steps them in order.
//!
//! Integration glue owned by the main model. Module APIs are fixed by
//! `docs/CONTRACT.md`; this file only wires them together.

use js_sys::{Float32Array, Uint32Array};

use crate::consts::*;
use crate::events::Events;
use crate::fx::Fx;
use crate::layout::{self, Layout};
use crate::peds::Peds;
use crate::traffic::Traffic;
use crate::weather::{Env, EnvState, Rain, Water};

/// Largest simulated time step; larger `dt` values are clamped.
pub const MAX_DT: f32 = 0.1;

pub struct World {
    seed: u32,
    layout: Layout,
    env: Env,
    traffic: Traffic,
    peds: Peds,
    rain: Rain,
    water: Water,
    events: Events,
    fx: Fx,
    traffic_multiplier: f32,
    env_state: EnvState,
    buf: Vec<f32>,
}

impl World {
    pub fn new(seed: u32) -> Self {
        let layout = layout::generate(seed);
        let env = Env::new(seed);
        let traffic = Traffic::new(&layout, seed);
        let peds = Peds::new(&layout, seed);
        let rain = Rain::new(seed);
        let water = Water::new(seed);
        let events = Events::new(seed);
        let fx = Fx::new(&layout, seed);
        let mut world = World {
            seed,
            layout,
            env,
            traffic,
            peds,
            rain,
            water,
            events,
            fx,
            traffic_multiplier: 1.0,
            env_state: EnvState::default(),
            buf: Vec::with_capacity(MAX_RAIN * RAIN_STRIDE),
        };
        world.refresh_env_state();
        world
    }

    /// Recompute the cached environment snapshot without advancing time.
    fn refresh_env_state(&mut self) {
        let mut st = self.env.state();
        st.lightning = self.events.lightning_flash();
        st.traffic_density = (st.traffic_density * self.traffic_multiplier).clamp(0.0, 1.0);
        self.env_state = st;
    }

    /// Rebuild the block (and every simulation module) from a new seed.
    /// Returns the new layout JSON.
    pub fn regenerate(&mut self, seed: u32) -> String {
        self.seed = seed;
        self.layout = layout::generate(seed);
        self.traffic.reset(&self.layout, seed);
        self.peds.reset(&self.layout, seed);
        self.rain.reset(seed);
        self.water.reset(seed);
        self.events.reset(seed);
        self.fx.reset(&self.layout, seed);
        self.refresh_env_state();
        self.layout.to_json()
    }

    pub fn step(&mut self, dt: f32) {
        let dt = dt.clamp(0.0, MAX_DT);
        self.env.update(dt);
        let st = self.env.state();
        self.events.update(dt, &st, &self.layout);
        self.refresh_env_state();
        let st = self.env_state;

        // Pedestrians move first so that traffic sees this frame's crosswalk
        // occupancy and can yield to it.
        self.peds.update(dt, &st, &self.traffic);
        self.traffic.update(dt, &st, &self.peds);
        self.rain.update(dt, &st);
        self.water.update(dt, &st);
        self.fx.update(dt, &st, &self.events);
    }

    pub fn layout_json(&self) -> String {
        self.layout.to_json()
    }

    pub fn layout(&self) -> &Layout {
        &self.layout
    }

    pub fn env_state(&self) -> &EnvState {
        &self.env_state
    }

    pub fn set_time(&mut self, hours: f32) {
        self.env.set_time(hours);
        self.refresh_env_state();
    }

    pub fn set_auto_cycle(&mut self, on: bool) {
        self.env.set_auto_cycle(on);
    }

    pub fn set_weather(&mut self, kind: u32) {
        self.env.set_weather(kind);
    }

    pub fn set_auto_weather(&mut self, on: bool) {
        self.env.set_auto_weather(on);
    }

    pub fn weather_kind(&self) -> u32 {
        self.env.weather_kind()
    }

    pub fn set_traffic_multiplier(&mut self, m: f32) {
        self.traffic_multiplier = m.clamp(0.0, 3.0);
    }

    pub fn set_view_focus(&mut self, x: f32, y: f32, z: f32, radius: f32) {
        self.rain.set_focus(x, y, z);
        self.rain.set_radius(radius);
        self.water.set_focus(x, z);
    }

    pub fn click_sign(&mut self, id: u32) {
        self.fx.click_sign(id);
    }

    pub fn click_lamp(&mut self, id: u32) {
        self.fx.click_lamp(id);
    }

    pub fn click_water(&mut self, x: f32, z: f32) {
        self.water.add_ripple(x, z, 1.0);
    }

    /// Force an easter egg (debug / tests): `EVENT_*` constant.
    pub fn trigger_event(&mut self, kind: u32) {
        self.events.trigger(kind);
    }

    pub fn cars(&mut self) -> Float32Array {
        self.traffic.write_cars(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn peds(&mut self) -> Float32Array {
        self.peds.write(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn rain(&mut self) -> Float32Array {
        self.rain.write(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn ripples(&mut self) -> Float32Array {
        self.water.write(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn sign_states(&mut self) -> Float32Array {
        self.fx.write_signs(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn lamp_states(&mut self) -> Float32Array {
        self.fx.write_lamps(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn signal_states(&mut self) -> Float32Array {
        self.traffic.write_signals(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    pub fn env(&mut self) -> Float32Array {
        self.env.write(&mut self.buf);
        self.buf[ENV_LIGHTNING] = self.env_state.lightning;
        self.buf[ENV_TRAFFIC_DENSITY] = self.env_state.traffic_density;
        Float32Array::from(&self.buf[..])
    }

    pub fn poll_events(&mut self) -> Float32Array {
        self.events.drain(&mut self.buf);
        Float32Array::from(&self.buf[..])
    }

    /// [cars, peds, rain, ripples, signs, lamps, signals, queued events]
    pub fn counts(&mut self) -> Uint32Array {
        let counts = [
            self.traffic.car_count() as u32,
            self.peds.count() as u32,
            self.rain.count() as u32,
            self.water.count() as u32,
            self.layout.signs.len() as u32,
            self.layout.lamps.len() as u32,
            self.layout.traffic_lights.len() as u32,
            self.events.queued() as u32,
        ];
        Uint32Array::from(&counts[..])
    }

    pub fn seed(&self) -> u32 {
        self.seed
    }
}
