'use strict';

/*
 * The open choices of Just Icons, each one a named constant in this one place.
 * The window loads this file as a plain script and main requires it, so the
 * two sides always read the same answer. SWITCHES.md says what each one is,
 * which side is the default and why, and which tests cover each side.
 *
 * (A choice a person might really want either side of is a window setting or a
 * command line flag instead, and is listed in SWITCHES.md too: "show every
 * target group open" is a setting in the window.)
 */
const justiconsSwitches = {
  // 1. The picture shown before a run. false: a quick drawing of the logo, shaped and
  // padded the way each target says, and the words under it say it is a drawing. true: the
  // window asks the engine for the exact files of the ticked targets and shows those.
  EXACT_PREVIEW: false,

  // 2. What the start screen asks for. false: one logo ("Drop your logo here"). true: it also
  // takes a folder: a picker shows every logo in it as a tile, and the person chooses which to use
  // (a folder with exactly one usable logo goes straight on with it).
  START_TAKES_FOLDER: true,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justiconsSwitches;
} else if (typeof window !== 'undefined') {
  window.justiconsSwitches = justiconsSwitches;
}
