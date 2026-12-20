'use strict';

/*
 * The one place main.cjs gets the planning and the work from: src/plan.js and
 * src/engine.cjs, which know nothing about Electron. Kept in one file so the
 * window and the command line are certain to use the same two modules.
 */
module.exports = { plan: require('./plan.js'), engine: require('./engine.cjs') };
