// Meshtastic's bundled logger needs an API absent from browserify's util.
// The explicit file import avoids resolving back through the util override.
import util from '../node_modules/util/util.js';

export const types = util.types;
export function formatWithOptions(options, ...args) {
  // Logger arguments are normally objects; preserve its inspection settings.
  if (typeof args[0] !== 'string') {
    return args.map(value => util.inspect(value, options)).join(' ');
  }
  return util.format(...args);
}
