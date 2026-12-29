// Permissões BLUETOOTH antigas só até o Android 11 (necessárias p/ impressora térmica em aparelhos antigos).
const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function bluetoothLegado(config) {
  return withAndroidManifest(config, (cfg) => {
    const m = cfg.modResults.manifest;
    m['uses-permission'] = m['uses-permission'] || [];
    ['android.permission.BLUETOOTH', 'android.permission.BLUETOOTH_ADMIN'].forEach((nome) => {
      if (!m['uses-permission'].some((p) => p.$['android:name'] === nome)) {
        m['uses-permission'].push({ $: { 'android:name': nome, 'android:maxSdkVersion': '30' } });
      }
    });
    return cfg;
  });
};
