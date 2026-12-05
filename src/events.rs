//! Random easter-egg scheduler (UFO, cat, neon flash, blackout, lightning).
//!
//! Owned by the events agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::layout::Layout;
use crate::rng::Rng;
use crate::weather::EnvState;

pub struct Events {
    queue: Vec<f32>,
    rng: Rng,
    next_in: f32,
    flash: f32,
    lightning: f32,
}

impl Events {
    pub fn new(seed: u32) -> Self {
        Events {
            queue: Vec::new(),
            rng: Rng::new(seed ^ 0xE66_5),
            next_in: 25.0,
            flash: 0.0,
            lightning: 0.0,
        }
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Events::new(seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, layout: &Layout) {
        let _ = layout;
        self.flash = (self.flash - dt * 2.5).max(0.0);
        self.lightning = (self.lightning - dt * 4.0).max(0.0);
        self.next_in -= dt;
        if self.next_in <= 0.0 {
            self.next_in = self.rng.range_f32(35.0, 80.0);
            let kind = self.rng.range_u32(0, 3);
            self.trigger(kind);
        }
        if env.rain > 0.85 && self.rng.chance(dt * 0.12) {
            self.trigger(EVENT_LIGHTNING);
        }
    }

    /// Queue an event for the renderer. Used by the scheduler, by tests and by
    /// the debug API.
    pub fn trigger(&mut self, kind: u32) {
        if self.queue.len() / EVENT_STRIDE >= MAX_EVENTS {
            return;
        }
        let mut rec = [0.0f32; EVENT_STRIDE];
        rec[0] = kind as f32;
        match kind {
            EVENT_UFO => {
                rec[1] = self.rng.range_f32(-90.0, -60.0);
                rec[2] = self.rng.range_f32(26.0, 38.0);
                rec[3] = self.rng.range_f32(-10.0, 30.0);
                rec[4] = -rec[1];
                rec[5] = self.rng.range_f32(-20.0, 5.0);
                rec[6] = self.rng.range_f32(7.0, 11.0);
                rec[7] = self.rng.next_u32() as f32;
            }
            EVENT_CAT => {
                rec[1] = self.rng.range_f32(-60.0, 60.0);
                rec[2] = -12.0;
                rec[3] = rec[1] + self.rng.range_f32(-8.0, 8.0);
                rec[4] = 12.0;
                rec[5] = self.rng.range_f32(2.6, 3.6);
                rec[6] = self.rng.next_u32() as f32;
            }
            EVENT_NEON_FLASH => {
                rec[1] = 0.7;
                rec[2] = 1.0;
                self.flash = 1.0;
            }
            EVENT_LIGHTNING => {
                rec[1] = self.rng.range_f32(0.7, 1.0);
                rec[2] = self.rng.range_f32(-80.0, 80.0);
                rec[3] = self.rng.range_f32(-50.0, 0.0);
                rec[4] = 0.35;
                self.lightning = rec[1];
            }
            EVENT_BLACKOUT => {
                rec[1] = 2.2;
                self.flash = -1.0;
            }
            _ => {}
        }
        self.queue.extend_from_slice(&rec);
    }

    /// Number of events currently waiting to be drained.
    pub fn queued(&self) -> usize {
        self.queue.len() / EVENT_STRIDE
    }

    /// Move queued events into `out` (EVENT_STRIDE floats each) and clear them.
    pub fn drain(&mut self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.queue);
        self.queue.clear();
    }

    /// Global neon multiplier: >1 during a sync flash, <1 during a blackout,
    /// 1 otherwise. Applied by `Fx` to every sign.
    pub fn neon_multiplier(&self) -> f32 {
        if self.flash > 0.0 {
            1.0 + self.flash
        } else if self.flash < 0.0 {
            0.08
        } else {
            1.0
        }
    }

    /// Current lightning flash strength 0..1 (decays quickly).
    pub fn lightning_flash(&self) -> f32 {
        self.lightning.clamp(0.0, 1.0)
    }
}
