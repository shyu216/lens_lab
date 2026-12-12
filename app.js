/* Page bootstrap. Each HTML page declares its mode with <body data-mode="...">.
 * Shared code lives in js/core.js, js/optics.js, js/three-utils.js and js/modes/*.js.
 */
(() => {
  'use strict';
  const mode = document.body.dataset.mode || 'image';
  window.LL.boot(mode);
})();
