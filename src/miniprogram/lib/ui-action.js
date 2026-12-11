// View interactions do not inherit WeChat button's disabled/loading behavior.
// Every action is explicitly dispatched on its owning Page or Component.
function blocked(value) { return value === true || value === 'true' || value === 1 || value === '1'; }
const uiActionMethods = {
  onUiAction(event) {
    const dataset = event?.currentTarget?.dataset || {};
    if (blocked(dataset.uiDisabled)) return;
    const handler = dataset.uiHandler;
    if (typeof handler !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(handler) || handler === 'onUiAction') return;
    // Never interpret a dataset as a property path or invoke framework methods.
    if (['constructor', 'setData', 'triggerEvent', 'selectComponent'].includes(handler)) return;
    if (typeof this[handler] === 'function') return this[handler](event);
  },
};
module.exports = { uiActionMethods, blocked };
