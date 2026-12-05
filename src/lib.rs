//! Neon Street Block - Rust/WASM simulation core.
//!
//! This crate owns every piece of simulation state: procedural block layout,
//! traffic, pedestrians, weather/time state machine, rain, water ripples,
//! easter-egg scheduling and neon/lamps state. TypeScript only renders it.
//!
//! The exported surface below is the cross-language contract; see
//! `docs/CONTRACT.md` and the mirror in `web/src/contract.ts`.

pub mod consts;
pub mod events;
pub mod fx;
pub mod layout;
pub mod peds;
pub mod rng;
pub mod traffic;
pub mod weather;
pub mod world;

use js_sys::{Float32Array, Uint32Array};
use wasm_bindgen::prelude::*;

use crate::world::World as Sim;

/// Bumped whenever the wasm <-> TypeScript contract changes.
pub const CONTRACT_VERSION: &str = "1.0.0";

/// Simulation handle held by the TypeScript side.
#[wasm_bindgen]
pub struct World {
    sim: Sim,
}

#[wasm_bindgen]
impl World {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> World {
        World { sim: Sim::new(seed) }
    }

    /// JSON layout of the current block (see `docs/CONTRACT.md`).
    pub fn layout_json(&self) -> String {
        self.sim.layout_json()
    }

    /// Rebuild everything from `seed`, returning the new layout JSON.
    pub fn regenerate(&mut self, seed: u32) -> String {
        self.sim.regenerate(seed)
    }

    /// Advance the simulation by `dt` seconds (clamped to 0.1 s).
    pub fn step(&mut self, dt: f32) {
        self.sim.step(dt);
    }

    pub fn cars(&mut self) -> Float32Array {
        self.sim.cars()
    }

    pub fn peds(&mut self) -> Float32Array {
        self.sim.peds()
    }

    pub fn rain(&mut self) -> Float32Array {
        self.sim.rain()
    }

    pub fn ripples(&mut self) -> Float32Array {
        self.sim.ripples()
    }

    pub fn sign_states(&mut self) -> Float32Array {
        self.sim.sign_states()
    }

    pub fn lamp_states(&mut self) -> Float32Array {
        self.sim.lamp_states()
    }

    pub fn signal_states(&mut self) -> Float32Array {
        self.sim.signal_states()
    }

    pub fn env(&mut self) -> Float32Array {
        self.sim.env()
    }

    /// Drains the easter-egg queue (EVENT_STRIDE floats per event).
    pub fn poll_events(&mut self) -> Float32Array {
        self.sim.poll_events()
    }

    /// [cars, peds, rain, ripples, signs, lamps, signals, queued events]
    pub fn counts(&mut self) -> Uint32Array {
        self.sim.counts()
    }

    pub fn set_time(&mut self, hours: f32) {
        self.sim.set_time(hours);
    }

    pub fn set_auto_cycle(&mut self, on: bool) {
        self.sim.set_auto_cycle(on);
    }

    pub fn set_weather(&mut self, kind: u32) {
        self.sim.set_weather(kind);
    }

    pub fn set_auto_weather(&mut self, on: bool) {
        self.sim.set_auto_weather(on);
    }

    pub fn weather_kind(&self) -> u32 {
        self.sim.weather_kind()
    }

    pub fn set_traffic_multiplier(&mut self, m: f32) {
        self.sim.set_traffic_multiplier(m);
    }

    /// Rain particle volume: centre + half extent. Pass the midpoint between
    /// the camera and its target, sized to the view distance, each frame.
    pub fn set_view_focus(&mut self, x: f32, y: f32, z: f32, radius: f32) {
        self.sim.set_view_focus(x, y, z, radius);
    }

    pub fn click_sign(&mut self, id: u32) {
        self.sim.click_sign(id);
    }

    pub fn click_lamp(&mut self, id: u32) {
        self.sim.click_lamp(id);
    }

    pub fn click_water(&mut self, x: f32, z: f32) {
        self.sim.click_water(x, z);
    }

    /// Force an easter egg (`EVENT_*` constant). Debug / tests only.
    pub fn trigger_event(&mut self, kind: u32) {
        self.sim.trigger_event(kind);
    }

    pub fn seed(&self) -> u32 {
        self.sim.seed()
    }
}

/// Contract version string, asserted by the TypeScript side at start-up.
#[wasm_bindgen]
pub fn contract_version() -> String {
    CONTRACT_VERSION.to_string()
}

/// JSON fingerprint of every stride / capacity constant, so the TypeScript
/// mirror in `web/src/contract.ts` can be verified at start-up.
#[wasm_bindgen]
pub fn contract_fingerprint() -> String {
    serde_json::json!({
        "version": CONTRACT_VERSION,
        "carStride": consts::CAR_STRIDE,
        "pedStride": consts::PED_STRIDE,
        "rainStride": consts::RAIN_STRIDE,
        "rippleStride": consts::RIPPLE_STRIDE,
        "signStateStride": consts::SIGN_STATE_STRIDE,
        "lampStateStride": consts::LAMP_STATE_STRIDE,
        "signalStateStride": consts::SIGNAL_STATE_STRIDE,
        "envStride": consts::ENV_STRIDE,
        "eventStride": consts::EVENT_STRIDE,
        "maxCars": consts::MAX_CARS,
        "maxPeds": consts::MAX_PEDS,
        "maxRain": consts::MAX_RAIN,
        "maxRipples": consts::MAX_RIPPLES,
        "maxEvents": consts::MAX_EVENTS,
    })
    .to_string()
}
