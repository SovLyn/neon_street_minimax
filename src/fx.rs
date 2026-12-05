//! Per-sign and per-lamp dynamic state: flicker, click glitch, lamp toggles.
//!
//! Owned by the fx agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::events::Events;
use crate::layout::Layout;
use crate::rng::Rng;
use crate::weather::EnvState;

pub struct Fx {
    /// SIGN_STATE_STRIDE floats per sign, layout order.
    signs: Vec<f32>,
    /// LAMP_STATE_STRIDE floats per lamp, layout order.
    lamps: Vec<f32>,
    /// Manual lamp override: None = follow the environment.
    lamp_manual: Vec<Option<bool>>,
    glitch: Vec<f32>,
    rng: Rng,
    time: f32,
}

impl Fx {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let mut fx = Fx {
            signs: vec![0.0; layout.signs.len() * SIGN_STATE_STRIDE],
            lamps: vec![0.0; layout.lamps.len() * LAMP_STATE_STRIDE],
            lamp_manual: vec![None; layout.lamps.len()],
            glitch: vec![0.0; layout.signs.len()],
            rng: Rng::new(seed ^ 0xF8_5),
            time: 0.0,
        };
        fx.update(0.0, &EnvState::default(), &Events::new(seed));
        fx
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Fx::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, events: &Events) {
        self.time += dt;
        let mult = events.neon_multiplier();
        for (i, sign) in self.signs.chunks_exact_mut(SIGN_STATE_STRIDE).enumerate() {
            let g = &mut self.glitch[i];
            *g = (*g - dt * 1.4).max(0.0);
            let base = 0.35 + env.neon_level * 0.65;
            let flicker = if self.rng.chance(0.02) { 0.4 } else { 1.0 };
            let intensity = if *g > 0.0 {
                base * (0.15 + self.rng.next_f32() * 1.4)
            } else {
                base * flicker * mult
            };
            sign[SIGN_STATE_INTENSITY] = intensity;
            sign[SIGN_STATE_GLITCH] = *g;
        }
        for (i, lamp) in self.lamps.chunks_exact_mut(LAMP_STATE_STRIDE).enumerate() {
            let auto_on = env.street_light > 0.25;
            let on = self.lamp_manual[i].unwrap_or(auto_on);
            lamp[LAMP_STATE_ON] = if on { 1.0 } else { 0.0 };
            lamp[LAMP_STATE_INTENSITY] = if on { 0.4 + env.street_light * 0.6 } else { 0.0 };
        }
    }

    /// Click on a neon sign: short flicker / glitch burst.
    pub fn click_sign(&mut self, id: u32) {
        if let Some(g) = self.glitch.get_mut(id as usize) {
            *g = 1.0;
        }
    }

    /// Click on a street lamp: toggle it (manual override wins until the next
    /// `reset`).
    pub fn click_lamp(&mut self, id: u32) {
        if let Some(slot) = self.lamp_manual.get_mut(id as usize) {
            let currently_on = self.lamps[id as usize * LAMP_STATE_STRIDE + LAMP_STATE_ON] > 0.5;
            *slot = Some(!currently_on);
        }
    }

    pub fn write_signs(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.signs);
    }

    pub fn write_lamps(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.lamps);
    }
}
