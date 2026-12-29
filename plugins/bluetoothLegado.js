// Permissões BLUETOOTH antigas + serviço de impressão em segundo plano.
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
    // Impressão com o app minimizado (Notifee): serviço do tipo "aparelho conectado" (impressora Bluetooth)
    m.$['xmlns:tools'] = m.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    if (!m['uses-permission'].some((p) => p.$['android:name'] === 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE')) {
      m['uses-permission'].push({ $: { 'android:name': 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE' } });
    }
    const app = m.application[0];
    app.service = (app.service || []).filter((sv) => sv.$['android:name'] !== 'app.notifee.core.ForegroundService');
    app.service.push({ $: {
      'android:name': 'app.notifee.core.ForegroundService',
      'android:exported': 'false',
      'android:foregroundServiceType': 'connectedDevice',
      'tools:replace': 'android:foregroundServiceType',
    } });
    return cfg;
  });
};
