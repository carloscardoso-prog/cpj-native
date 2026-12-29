/**
 * InputSystem — ponto de entrada. Ordem: adapter -> mapper -> bridge.
 * Carregado pelo preload após os patches.
 */
require('./gamepad-adapter');
require('./input-mapper');
require('./client-input-bridge');