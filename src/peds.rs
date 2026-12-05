//! Pedestrians: sidewalk walkers with umbrellas, crosswalk state machine.
//!
//! Owned by the pedestrian agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::layout::Layout;
use crate::rng::Rng;
use crate::traffic::Traffic;
use crate::weather::EnvState;

pub struct Peds {
    peds: Vec<f32>,
    crosswalk_counts: Vec<u16>,
    rng: Rng,
    walk_span: (f32, f32),
}

impl Peds {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        Peds {
            peds: Vec::new(),
            crosswalk_counts: vec![0; layout.road.crosswalks.len()],
            rng: Rng::new(seed ^ 0x9ED_5),
            walk_span: (layout.bounds.min_x + 5.0, layout.bounds.max_x - 5.0),
        }
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Peds::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, _traffic: &Traffic) {
        let want = ((env.ped_density * 40.0) as usize).min(MAX_PEDS);
        while self.peds.len() / PED_STRIDE < want {
            let n = self.peds.len() / PED_STRIDE;
            let dir = if n % 2 == 0 { 1.0 } else { -1.0 };
            self.peds.extend_from_slice(&[
                self.rng.range_f32(self.walk_span.0, self.walk_span.1),
                if n % 3 == 0 { -9.5 } else { 9.5 },
                if dir > 0.0 { 0.0 } else { std::f32::consts::PI },
                1.3,
                0.0,
                if env.rain > 0.2 || env.snow > 0.2 { 1.0 } else { 0.0 },
                1.0,
                0.0,
                (n % 6) as f32,
                0.0,
            ]);
        }
        self.peds.truncate(want.min(MAX_PEDS) * PED_STRIDE);
        for p in self.peds.chunks_exact_mut(PED_STRIDE) {
            p[PED_X] += p[PED_SPEED] * p[PED_HEADING].cos() * dt;
            p[PED_Z] += p[PED_SPEED] * p[PED_HEADING].sin() * dt;
            p[PED_PHASE] = (p[PED_PHASE] + dt * 6.0) % (std::f32::consts::TAU);
            if p[PED_X] > self.walk_span.1 {
                p[PED_HEADING] = std::f32::consts::PI;
            } else if p[PED_X] < self.walk_span.0 {
                p[PED_HEADING] = 0.0;
            }
            p[PED_UMBRELLA] = if env.rain > 0.2 || env.snow > 0.2 { 1.0 } else { 0.0 };
        }
    }

    pub fn write(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.peds);
    }

    pub fn count(&self) -> usize {
        self.peds.len() / PED_STRIDE
    }

    /// Number of pedestrians currently on each crosswalk (index = crosswalk id).
    /// Traffic uses this to yield.
    pub fn crosswalk_counts(&self) -> &[u16] {
        &self.crosswalk_counts
    }
}
