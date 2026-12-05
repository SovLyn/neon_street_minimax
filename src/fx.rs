//! Per-sign and per-lamp dynamic state: flicker, click glitch, lamp toggles.
//!
//! Owned by the fx agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::events::Events;
use crate::layout::Layout;
use crate::rng::Rng;
use crate::weather::EnvState;

/// How long a click glitch lasts (seconds).
const GLITCH_TIME: f32 = 1.5;
/// Flicker cells per second for signs with a failing tube.
const FLICKER_HZ: f32 = 11.0;
/// Fraction of a sign's `flicker` tendency that becomes a dropout.
const FLICKER_DROPOUT: f32 = 0.35;

pub struct Fx {
    /// SIGN_STATE_STRIDE floats per sign, layout order.
    signs: Vec<f32>,
    /// LAMP_STATE_STRIDE floats per lamp, layout order.
    lamps: Vec<f32>,
    /// Manual lamp override: None = follow the environment.
    lamp_manual: Vec<Option<bool>>,
    /// Remaining glitch per sign, 1 → 0.
    glitch: Vec<f32>,
    /// Per-sign flicker tendency from the layout (0..1).
    flicker: Vec<f32>,
    rng: Rng,
    time: f32,
}

/// Cheap deterministic hash for the steady flicker pattern.
fn hash32(a: u32, b: u32) -> u32 {
    let mut h = a.wrapping_mul(0x9E37_79B9).wrapping_add(b.wrapping_mul(0x85EB_CA6B));
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h
}

impl Fx {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let mut fx = Fx {
            signs: vec![0.0; layout.signs.len() * SIGN_STATE_STRIDE],
            lamps: vec![0.0; layout.lamps.len() * LAMP_STATE_STRIDE],
            lamp_manual: vec![None; layout.lamps.len()],
            glitch: vec![0.0; layout.signs.len()],
            flicker: layout.signs.iter().map(|s| s.flicker.clamp(0.0, 1.0)).collect(),
            rng: Rng::new(seed ^ 0xF85),
            time: 0.0,
        };
        fx.update(0.0, &EnvState::default(), &Events::new(seed));
        fx
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Fx::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, events: &Events) {
        let dt = if dt.is_finite() { dt.clamp(0.0, 0.1) } else { 0.0 };
        self.time += dt;
        let mult = events.neon_multiplier();
        let base = 0.35 + env.neon_level.clamp(0.0, 1.0) * 0.65;
        let cell = (self.time * FLICKER_HZ) as u32;

        for (i, slot) in self.signs.chunks_exact_mut(SIGN_STATE_STRIDE).enumerate() {
            let g = self.glitch.get_mut(i).map(|g| {
                *g = (*g - dt / GLITCH_TIME).max(0.0);
                *g
            });
            let glitch = g.unwrap_or(0.0);

            let mut intensity = base * mult;
            // Signs with a failing tube drop out now and then.
            let tendency = self.flicker.get(i).copied().unwrap_or(0.0) * FLICKER_DROPOUT;
            if tendency > 0.0 {
                let h = hash32(i as u32, cell);
                let threshold = (tendency * u32::MAX as f32) as u32;
                if h < threshold {
                    intensity *= 0.25 + 0.5 * (h as f32 / threshold.max(1) as f32);
                }
            }
            // A click makes the sign stutter hard.
            if glitch > 0.0 {
                intensity = base * mult * (0.15 + self.rng.next_f32() * 1.4);
            }
            slot[SIGN_STATE_INTENSITY] = if intensity.is_finite() { intensity.clamp(0.0, 2.0) } else { base };
            slot[SIGN_STATE_GLITCH] = glitch;
        }

        let auto_on = env.street_light > 0.25;
        let level = (0.4 + env.street_light.clamp(0.0, 1.0) * 0.6).clamp(0.0, 1.0);
        for (i, slot) in self.lamps.chunks_exact_mut(LAMP_STATE_STRIDE).enumerate() {
            let on = self.lamp_manual.get(i).copied().flatten().unwrap_or(auto_on);
            slot[LAMP_STATE_ON] = if on { 1.0 } else { 0.0 };
            slot[LAMP_STATE_INTENSITY] = if on { level } else { 0.0 };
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
        let idx = id as usize;
        if idx >= self.lamp_manual.len() {
            return;
        }
        let currently_on = self
            .lamps
            .get(idx * LAMP_STATE_STRIDE + LAMP_STATE_ON)
            .copied()
            .unwrap_or(0.0)
            > 0.5;
        self.lamp_manual[idx] = Some(!currently_on);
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
