import { N, STATE } from "./config";
import { hash32 } from "./rng";
import type { Simulator } from "./sim";
import type { Weather } from "./weather";
import type { World } from "./world";

export interface Forecast {
  K: number;
  H: number;
  burnProb: Float32Array;  // (Y,X) probability a currently-unburned cell ignites within H steps
  arrival: Float32Array;   // (Y,X) expected steps-from-now until ignition (given it ignites); H+1 if never
  uncertainty: number;     // coefficient of variation of newly burned cells across members
  meanNew: number;         // mean newly burned cells within horizon
}

/**
 * Monte-Carlo ensemble: K stochastic copies of the CA from the current fire state, weather held at
 * the latest observation (persistence forecast), over H steps. Existing suppression/firebreak cells are respected;
 * future unit actions are not modelled. Member seeds never equal the real run's seed (no oracle).
 */
export function ensembleForecast(sim: Simulator, weather: Weather, K: number, H: number, salt: number, futureWeather?: Weather[]): Forecast {
  const cnt = new Float32Array(N);
  const arr = new Float32Array(N);
  const t0 = sim.t;
  const news: number[] = [];
  for (let k = 0; k < K; k++) {
    const m = sim.clone(hash32(sim.seed ^ 0xa5a5a5a5, salt, k + 1));
    m.setWeather(weather);
    for (let h = 0; h < H && m.burning > 0; h++) {
      if (futureWeather && futureWeather.length > 0) {
        m.setWeather(futureWeather[Math.min(h, futureWeather.length - 1)]);
      }
      m.step();
    }
    let nn = 0;
    for (let i = 0; i < N; i++) {
      const ia = m.ignitedAt[i];
      if (ia >= t0 && sim.state[i] === STATE.UNBURNED) {
        cnt[i]++; arr[i] += ia - t0; nn++;
      }
    }
    news.push(nn);
  }
  const burnProb = new Float32Array(N), arrival = new Float32Array(N).fill(H + 1);
  for (let i = 0; i < N; i++) {
    if (cnt[i] > 0) { burnProb[i] = cnt[i] / K; arrival[i] = arr[i] / cnt[i]; }
  }
  const mean = news.reduce((a, b) => a + b, 0) / K;
  const sd = Math.sqrt(news.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, K - 1));
  return { K, H, burnProb, arrival, uncertainty: mean > 1 ? sd / mean : 0, meanNew: mean };
}

/** Non-ensemble stand-in used by the "no ensemble" ablation: static susceptibility, no timing information. */
export function staticForecast(world: World, H: number): Forecast {
  return { K: 0, H, burnProb: world.risk, arrival: new Float32Array(N).fill(1), uncertainty: 0, meanNew: 0 };
}
