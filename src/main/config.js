const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const DEFAULTS = {
  // Window / display
  width: 1520,
  height: 960,
  fullscreen: false,
  // Game
  autoLogin: true,
  volume: 1.0,
  // Future: gamepad profile, deadzone, sensitivity...
};

let cache = null;

function configPath() {
  return path.join(app.getPath('userData'), 'cpj-native-config.json');
}

function load() {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  fs.writeFileSync(configPath(), JSON.stringify(cache, null, 2));
  return cache;
}

function get() {
  return load();
}

module.exports = { load, save, get, configPath };