import { replaceOnce } from './adapter.mjs';

/** The controller is the only runtime user of the bank loader; source-bank.js itself stays unmodified. */
export function adaptSourceMotionTransport(rel, code) {
  if (rel !== 'src/game/motion/source-controller.js') return code;
  return replaceOnce(code, "import {SourcePose,loadSourceBank,clamp,mod} from './source-bank.js';",
    "import {SourcePose,clamp,mod} from './source-bank.js';\nimport {loadSourceBank} from '../../../patches/local-quality/source-motion-loader.mjs';", 'compact source motion loader');
}
