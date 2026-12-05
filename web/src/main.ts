import { bootstrap } from './app';

const canvas = document.getElementById('stage');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('missing #stage canvas');
}

void bootstrap(canvas);
