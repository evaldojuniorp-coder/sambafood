// Módulo Bluetooth clássico (só no app nativo). No Expo Go o nativo não existe: devolve null sem quebrar.
let mod = null;
try {
  const { NativeModules } = require('react-native');
  if (!NativeModules.RNBluetoothClassic) throw new Error('sem nativo');
  const m = require('react-native-bluetooth-classic');
  mod = (m && m.default) || m;
  if (!mod || typeof mod.getBondedDevices !== 'function') mod = null;
} catch (e) {
  mod = null;
}
export default mod;
