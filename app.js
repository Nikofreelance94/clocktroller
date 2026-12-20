// =========================================================================
// CLOCKTROLLER — Fase 2: Watchface Studio + Control total LY716 / FitPro
// Archivo principal de lógica (Web Bluetooth + Ajustes + Alarmas + Actividad + Clima)
// Actualización: Sincronización multiprueba y decodificador ampliado para pasos (0x15)
// =========================================================================

// -------------------------------------------------------------------------
// 1. CONFIGURACIÓN BLUETOOTH (UUIDs confirmados en tu nRF Connect)
// -------------------------------------------------------------------------
const BLE = {
  UART_SERVICE: '6e400001-b5a3-f393-e0a9-e50e24dcca9d',
  UART_WRITE:   '6e400002-b5a3-f393-e0a9-e50e24dcca9d',
  UART_NOTIFY:  '6e400003-b5a3-f393-e0a9-e50e24dcca9d',

  // Servicio de transferencia rápida de esferas (confirmado en tu nRF Connect)
  FAST_SERVICE: 0xffff,
  FAST_WRITE:   0xff22, // Write Without Response
  FAST_NOTIFY:  0xff11, // Notify (confirmaciones de bloque)

  BATTERY_SERVICE: 0x180f,
  BATTERY_LEVEL:   0x2a19,

  DEVICE_INFO_SERVICE: 0x180a,
  CHAR_MANUFACTURER:   0x2a29,
  CHAR_FIRMWARE:       0x2a26,
  CHAR_HARDWARE:       0x2a27,

  CHUNK_SIZE: 20,
  CHUNK_DELAY_MS: 40
};

// Llaves de almacenamiento local del navegador
const STORAGE = {
  SETTINGS: 'clocktroller_settings_v1',
  ALARMS:   'clocktroller_alarms_v1',
  WEATHER:  'clocktroller_weather_v1'
};

// Estado de la conexión BLE
const bleState = {
  device: null,
  server: null,
  writeChar: null,
  notifyChar: null,
  batteryChar: null,
  fastWriteChar: null,
  fastNotifyChar: null,
  fastRxCount: 0,
  fastAckResolver: null,
  writeQueue: Promise.resolve(),
  rxBuffer: []
};

// Estado de actividad en vivo
const activityState = {
  steps: 0,
  distanceKm: 0,
  calories: 0,
  dateLabel: 'Sin datos aún',
  history: [],
  lastRawPacket: null
};

// Ajustes persistentes del usuario
const DEFAULT_SETTINGS = {
  wristEnable: true,
  wristStart: 7,
  wristEnd: 22,
  dndEnable: false,
  dndStart: 22,
  dndEnd: 7,
  sitEnable: false,
  sitInterval: 60,
  sitStart: 9,
  sitEnd: 18,
  sitLunch: true,
  timeFormat: 0,     // 0 = 24h, 1 = 12h
  stepGoal: 5000,
  weatherCity: 'Bogotá',
  weatherLat: 4.7110,
  weatherLon: -74.0721,
  weatherAutoConnect: true,
  weatherNotify: true
};

let settings = { ...DEFAULT_SETTINGS, ...loadStorage(STORAGE.SETTINGS, {}) };
let alarms = loadStorage(STORAGE.ALARMS, []);
let weatherData = loadStorage(STORAGE.WEATHER, null);

// Días seleccionados en el formulario de nueva alarma (bits 0..6 = L..D)
const selectedAlarmDays = new Set();

// -------------------------------------------------------------------------
// 2. REFERENCIAS AL DOM (Elementos de index.html)
// -------------------------------------------------------------------------
const dot = document.getElementById('dot');
const statusText = document.getElementById('statusText');
const hwInfoText = document.getElementById('hwInfoText');
const batteryText = document.getElementById('batteryText');
const batteryFill = document.getElementById('batteryFill');
const clockLive = document.getElementById('clockLive');
const logBox = document.getElementById('log');
const toastEl = document.getElementById('toast');

const btnConnect = document.getElementById('btnConnect');
const btnDisconnect = document.getElementById('btnDisconnect');

// Pestaña Actividad
const activityDateBadge = document.getElementById('activityDateBadge');
const stepRingFill = document.getElementById('stepRingFill');
const stepsValue = document.getElementById('stepsValue');
const goalValue = document.getElementById('goalValue');
const distanceValue = document.getElementById('distanceValue');
const caloriesValue = document.getElementById('caloriesValue');
const chartCount = document.getElementById('chartCount');
const activityChart = document.getElementById('activityChart');
const btnSyncSteps = document.getElementById('btnSyncSteps');
const btnTestPacket = document.getElementById('btnTestPacket');
const decoderMode = document.getElementById('decoderMode');
const packetInspector = document.getElementById('packetInspector');

// Pestaña Ajustes
const setWristEnable = document.getElementById('setWristEnable');
const setWristStart = document.getElementById('setWristStart');
const setWristEnd = document.getElementById('setWristEnd');
const btnApplyWrist = document.getElementById('btnApplyWrist');

const setDndEnable = document.getElementById('setDndEnable');
const setDndStart = document.getElementById('setDndStart');
const setDndEnd = document.getElementById('setDndEnd');
const btnApplyDnd = document.getElementById('btnApplyDnd');

const setSitEnable = document.getElementById('setSitEnable');
const setSitInterval = document.getElementById('setSitInterval');
const setSitStart = document.getElementById('setSitStart');
const setSitEnd = document.getElementById('setSitEnd');
const setSitLunch = document.getElementById('setSitLunch');
const btnApplySit = document.getElementById('btnApplySit');

const setTimeFormat = document.getElementById('setTimeFormat');
const setStepGoal = document.getElementById('setStepGoal');
const btnApplyFormat = document.getElementById('btnApplyFormat');
const btnApplyGoal = document.getElementById('btnApplyGoal');
const btnSyncTime = document.getElementById('btnSyncTime');
const btnApplyAllSettings = document.getElementById('btnApplyAllSettings');

// Pestaña Alarmas
const alarmCountBadge = document.getElementById('alarmCountBadge');
const alarmList = document.getElementById('alarmList');
const btnSyncAlarms = document.getElementById('btnSyncAlarms');
const alarmTime = document.getElementById('alarmTime');
const alarmLabel = document.getElementById('alarmLabel');
const btnAddAlarm = document.getElementById('btnAddAlarm');

// Pestaña Clima
const weatherUpdatedBadge = document.getElementById('weatherUpdatedBadge');
const weatherIcon = document.getElementById('weatherIcon');
const weatherTemp = document.getElementById('weatherTemp');
const weatherDesc = document.getElementById('weatherDesc');
const weatherMeta = document.getElementById('weatherMeta');
const weatherCityInput = document.getElementById('weatherCityInput');
const btnFetchWeather = document.getElementById('btnFetchWeather');
const btnUseGps = document.getElementById('btnUseGps');
const chkWeatherAutoConnect = document.getElementById('chkWeatherAutoConnect');
const chkWeatherNotify = document.getElementById('chkWeatherNotify');
const btnSendWeather = document.getElementById('btnSendWeather');

// Pestaña Mensajes / Lab
const btnFind = document.getElementById('btnFind');
const btnPerms = document.getElementById('btnPerms');
const appIcon = document.getElementById('appIcon');
const msgInput = document.getElementById('msgInput');
const btnSendMsg = document.getElementById('btnSendMsg');
const hexInput = document.getElementById('hexInput');
const btnSendHex = document.getElementById('btnSendHex');
const btnClearLog = document.getElementById('btnClearLog');

// -------------------------------------------------------------------------
// 3. UTILIDADES GENERALES
// -------------------------------------------------------------------------
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

function addLog(text) {
  const time = new Date().toLocaleTimeString();
  logBox.textContent += `[${time}] ${text}\n`;
  logBox.scrollTop = logBox.scrollHeight;
}

function loadStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    addLog(`No se pudo guardar localmente: ${err.message}`);
  }
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function hexToBytes(hexStr) {
  const clean = hexStr.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) {
    throw new Error('Hexadecimal inválido (debe tener cantidad par de caracteres).');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    out[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return out;
}

function cleanAsciiForWatch(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function clampHour(value, fallback) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(0, Math.min(23, n));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isConnected() {
  return Boolean(bleState.device && bleState.device.gatt.connected && bleState.writeChar);
}

// -------------------------------------------------------------------------
// 4. CONSTRUCTOR DE TRAMAS FITPRO / LY716
// -------------------------------------------------------------------------
// Estructura estándar del protocolo LY716:
// [0xCD, totalLenHi, totalLenLo, cmd, 0x01, key, valLenHi, valLenLo, ...payload]
// Donde totalLen = 5 + payload.length
function buildFitProPacket(cmd, key, payload = []) {
  const valLen = payload.length;
  const totalLen = 5 + valLen;
  return new Uint8Array([
    0xCD,
    (totalLen >> 8) & 0xFF,
    totalLen & 0xFF,
    cmd & 0xFF,
    0x01,
    key & 0xFF,
    (valLen >> 8) & 0xFF,
    valLen & 0xFF,
    ...payload
  ]);
}

// -------------------------------------------------------------------------
// 5. CONEXIÓN BLUETOOTH, COLA DE ENVÍO Y REENSAMBLADOR DE PAQUETES
// -------------------------------------------------------------------------
function updateConnectionUI(connected) {
  dot.classList.toggle('online', connected);
  statusText.textContent = connected
    ? `Conectado a ${bleState.device.name || 'T900 Ultra 2'}`
    : 'Desconectado';

  btnConnect.disabled = connected;
  btnDisconnect.disabled = !connected;

  document.querySelectorAll('[data-needs-ble]').forEach(el => {
    el.disabled = !connected;
  });

  if (!connected) {
    hwInfoText.textContent = 'Control directo por Web Bluetooth · Sin conectar';
    updateBatteryUI(null);
    bleState.fastWriteChar = null;
    bleState.fastNotifyChar = null;
    const badge = document.getElementById('wfChannelBadge');
    if (badge) badge.textContent = 'Canal 0xFFFF: Sin conectar';
  }
}

function updateBatteryUI(percent) {
  if (percent === null || Number.isNaN(percent)) {
    batteryText.textContent = '--%';
    batteryFill.style.width = '0%';
    return;
  }
  const safe = Math.max(0, Math.min(100, percent));
  batteryText.textContent = `${safe}%`;
  batteryFill.style.width = `${safe}%`;
  batteryFill.style.background = safe <= 20 ? '#ef4444' : safe <= 45 ? '#f59e0b' : '#22c55e';
}

function sendRawBytes(byteArray, label = '') {
  bleState.writeQueue = bleState.writeQueue
    .then(async () => {
      if (!isConnected()) {
        addLog('Aviso: Conecta el reloj antes de enviar órdenes.');
        return;
      }

      const data = new Uint8Array(byteArray);
      addLog(`ENVIADO${label ? ` (${label})` : ''} → ${bytesToHex(data)}`);

      for (let i = 0; i < data.length; i += BLE.CHUNK_SIZE) {
        const chunk = data.slice(i, i + BLE.CHUNK_SIZE);
        if (bleState.writeChar.properties.writeWithoutResponse) {
          await bleState.writeChar.writeValueWithoutResponse(chunk);
        } else {
          await bleState.writeChar.writeValueWithResponse(chunk);
        }
        if (data.length > BLE.CHUNK_SIZE) {
          await sleep(BLE.CHUNK_DELAY_MS);
        }
      }
    })
    .catch(err => {
      addLog(`Error BLE: ${err.message}`);
    });

  return bleState.writeQueue;
}

// Reensambla notificaciones de 6e400003 incluso si llegan divididas o encadenadas
function handleIncomingUartBytes(chunk) {
  addLog(`RELOJ ← ${bytesToHex(chunk)}`);

  // Respuestas cortas de confirmación (ACK) empiezan por 0xDC
  if (chunk[0] === 0xDC && bleState.rxBuffer.length === 0) {
    addLog('Confirmación ACK (0xDC) recibida del reloj.');
    return;
  }

  // Acumulamos en el buffer evitando descartar bytes sobrantes si llegan 2 tramas juntas
  if (bleState.rxBuffer.length === 0) {
    const startIdx = chunk.indexOf(0xCD);
    if (startIdx === -1) return;
    bleState.rxBuffer = Array.from(chunk.slice(startIdx));
  } else {
    // Si la trama anterior parecía incompleta y llegó una cabecera 0xCD nueva tras un fallo
    if (chunk[0] === 0xCD && bleState.rxBuffer.length >= 3) {
      const prevExpected = 3 + ((bleState.rxBuffer[1] << 8) | bleState.rxBuffer[2]);
      if (bleState.rxBuffer.length > prevExpected) {
        bleState.rxBuffer = Array.from(chunk);
      } else {
        bleState.rxBuffer.push(...chunk);
      }
    } else {
      bleState.rxBuffer.push(...chunk);
    }
  }

  // Extrae todas las tramas completas disponibles en el buffer
  while (bleState.rxBuffer.length >= 3) {
    if (bleState.rxBuffer[0] !== 0xCD) {
      const nextCd = bleState.rxBuffer.indexOf(0xCD);
      if (nextCd === -1) {
        bleState.rxBuffer = [];
        break;
      }
      bleState.rxBuffer = bleState.rxBuffer.slice(nextCd);
      if (bleState.rxBuffer.length < 3) break;
    }

    const bodyLen = (bleState.rxBuffer[1] << 8) | bleState.rxBuffer[2];
    const expectedTotal = 3 + bodyLen;

    // Protección contra longitud corrupta
    if (bodyLen < 5 || bodyLen > 512) {
      bleState.rxBuffer.shift();
      continue;
    }

    if (bleState.rxBuffer.length < expectedTotal) {
      break; // Faltan fragmentos por llegar
    }

    const fullPacket = new Uint8Array(bleState.rxBuffer.slice(0, expectedTotal));
    bleState.rxBuffer = bleState.rxBuffer.slice(expectedTotal);
    processCompletePacket(fullPacket);
  }
}

// Interpreta paquetes completos recibidos desde el reloj
function processCompletePacket(pkt) {
  if (pkt.length < 8 || pkt[0] !== 0xCD) return;

  const cmd = pkt[3];
  const key = pkt[5];
  const valLen = (pkt[6] << 8) | pkt[7];
  const payload = pkt.slice(8, 8 + valLen);

  // Comando 0x15 (y variantes 0x16/0x17 usadas por algunos clones FitPro)
  if (cmd === 0x15 || cmd === 0x16 || cmd === 0x17) {
    decodeActivityPacket(pkt, cmd, key, payload);
  } else {
    // Muestra en el inspector si el reloj respondió con otro comando inesperado
    addLog(`Trama recibida: Cmd 0x${cmd.toString(16).toUpperCase()}, Clave 0x${key.toString(16).toUpperCase()} (${valLen}B).`);
    if (!activityState.lastRawPacket) {
      packetInspector.textContent = [
        `Última trama recibida (no es 0x15): ${bytesToHex(pkt)}`,
        `Cmd: 0x${cmd.toString(16).padStart(2, '0').toUpperCase()} | Clave: 0x${key.toString(16).padStart(2, '0').toUpperCase()} | Largo: ${valLen}B`
      ].join('\n');
    }
  }
}

async function readDeviceInfoAndBattery(server) {
  // 1) Ficha técnica (0x180A)
  try {
    const infoService = await server.getPrimaryService(BLE.DEVICE_INFO_SERVICE);
    const readStr = async uuid => {
      try {
        const ch = await infoService.getCharacteristic(uuid);
        const val = await ch.readValue();
        return new TextDecoder().decode(val).replace(/\0/g, '').trim();
      } catch {
        return '';
      }
    };
    const mfg = await readStr(BLE.CHAR_MANUFACTURER);
    const fw = await readStr(BLE.CHAR_FIRMWARE);
    const hw = await readStr(BLE.CHAR_HARDWARE);
    const parts = [mfg, fw, hw ? `HW ${hw}` : ''].filter(Boolean);
    if (parts.length > 0) {
      hwInfoText.textContent = `Hardware detectado: ${parts.join(' · ')}`;
      addLog(`Ficha técnica (0x180A): ${parts.join(' / ')}`);
    }
  } catch {
    addLog('Nota: No se pudo leer 0x180A.');
  }

  // 2) Batería automática por notificaciones (0x180F / 0x2A19)
  try {
    const batService = await server.getPrimaryService(BLE.BATTERY_SERVICE);
    const batChar = await batService.getCharacteristic(BLE.BATTERY_LEVEL);
    bleState.batteryChar = batChar;

    const initialVal = await batChar.readValue();
    const pct = initialVal.getUint8(0);
    updateBatteryUI(pct);
    addLog(`Batería inicial (0x2A19): ${pct}%`);

    if (batChar.properties.notify) {
      await batChar.startNotifications();
      batChar.addEventListener('characteristicvaluechanged', ev => {
        const updatedPct = ev.target.value.getUint8(0);
        updateBatteryUI(updatedPct);
        addLog(`Batería actualizada automáticamente: ${updatedPct}%`);
      });
      addLog('Notificaciones automáticas de batería activadas.');
    }
  } catch {
    addLog('Nota: Servicio de batería 0x180F no disponible.');
  }

  // 3) Canal de alta velocidad para esferas (0xFFFF: 0xFF22 escritura / 0xFF11 respuestas)
  try {
    const fastService = await server.getPrimaryService(BLE.FAST_SERVICE);
    bleState.fastWriteChar = await fastService.getCharacteristic(BLE.FAST_WRITE);
    bleState.fastNotifyChar = await fastService.getCharacteristic(BLE.FAST_NOTIFY);

    if (bleState.fastNotifyChar.properties.notify) {
      await bleState.fastNotifyChar.startNotifications();
      bleState.fastNotifyChar.addEventListener('characteristicvaluechanged', ev => {
        const bytes = new Uint8Array(ev.target.value.buffer);
        bleState.fastRxCount++;
        addLog(`0xFF11 ← ${bytesToHex(bytes)}`);
        if (typeof onFastChannelNotification === 'function') {
          onFastChannelNotification(bytes);
        }
      });
    }

    const badge = document.getElementById('wfChannelBadge');
    if (badge) badge.textContent = 'Canal 0xFFFF: Listo (FF22/FF11)';
    addLog('Canal rápido 0xFFFF listo (escritura FF22 y respuestas FF11).');
  } catch {
    const badge = document.getElementById('wfChannelBadge');
    if (badge) badge.textContent = 'Canal 0xFFFF: No detectado';
    addLog('Nota: Canal rápido 0xFFFF no disponible; puedes usar UART como respaldo.');
  }
}

btnConnect.addEventListener('click', async () => {
  try {
    if (!navigator.bluetooth) {
      alert('Tu navegador no soporta Web Bluetooth. Usa Google Chrome en Android, Windows o Mac sobre localhost o HTTPS.');
      return;
    }

    addLog('Buscando reloj Bluetooth...');
    bleState.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [BLE.UART_SERVICE, BLE.FAST_SERVICE, BLE.BATTERY_SERVICE, BLE.DEVICE_INFO_SERVICE]
    });

    bleState.device.addEventListener('gattserverdisconnected', () => {
      addLog('Reloj desconectado.');
      bleState.rxBuffer = [];
      updateConnectionUI(false);
      showToast('Reloj desconectado');
    });

    addLog(`Conectando con ${bleState.device.name || 'T900 Ultra 2'}...`);
    bleState.server = await bleState.device.gatt.connect();

    const uartService = await bleState.server.getPrimaryService(BLE.UART_SERVICE);
    bleState.writeChar = await uartService.getCharacteristic(BLE.UART_WRITE);
    bleState.notifyChar = await uartService.getCharacteristic(BLE.UART_NOTIFY);

    await bleState.notifyChar.startNotifications();
    bleState.notifyChar.addEventListener('characteristicvaluechanged', event => {
      const chunk = new Uint8Array(event.target.value.buffer);
      handleIncomingUartBytes(chunk);
    });

    updateConnectionUI(true);
    addLog('Conexión BLE lista en canal 6e400001.');

    // Secuencia automática al conectar:
    await readDeviceInfoAndBattery(bleState.server);
    await sendEnablePermissions();
    await sendSyncTime();

    if (settings.weatherAutoConnect) {
      if (!weatherData) {
        await fetchWeatherByCoords(settings.weatherLat, settings.weatherLon, settings.weatherCity);
      }
      if (weatherData) {
        await sendWeatherToWatch(false);
      }
    }

    // Solicita los pasos actuales automáticamente al conectar
    await sleep(400);
    await requestStepsSync(false);

    showToast('Clocktroller conectado y sincronizado');
  } catch (err) {
    addLog(`Error de conexión: ${err.message}`);
  }
});

btnDisconnect.addEventListener('click', () => {
  if (bleState.device && bleState.device.gatt.connected) {
    bleState.device.gatt.disconnect();
  }
});

// -------------------------------------------------------------------------
// 6. MÓDULO DE ACTIVIDAD EN VIVO (SOLICITUD MULTIPRUEBA + DECODIFICADOR 0x15)
// -------------------------------------------------------------------------
function decodeSingle8ByteBlock(rec, mode) {
  if (mode === 'ly716') {
    const fieldA = (rec[0] << 8) | rec[1];
    const fieldB = (rec[2] << 8) | rec[3];
    const fieldC = (rec[4] << 8) | rec[5];
    const fieldD = (rec[6] << 8) | rec[7];

    const steps = fieldC > 0 ? fieldC : fieldA;
    const calories = fieldA > 0 && fieldC > 0 ? fieldA : Math.round(steps * 0.035);
    const distanceKm = fieldB > 0 ? fieldB / 1000 : Number((steps * 0.00068).toFixed(2));
    return {
      steps,
      calories,
      distanceKm,
      debug: `A=${fieldA}, B=${fieldB}, C=${fieldC}, D=${fieldD}`
    };
  }

  // Perfil FitPro clásico (campos empaquetados por bits en 8 bytes)
  const stepsStd = ((rec[1] & 0x0F) << 8) | rec[2];
  const calStd = ((rec[4] & 0x0F) << 8) | rec[5];
  const distMeters = ((rec[6] & 0x0F) << 8) | rec[7];

  const steps = stepsStd || ((rec[4] << 8) | rec[5]);
  const calories = calStd > 0 ? calStd : Math.round(steps * 0.035);
  const distanceKm = distMeters > 0 ? distMeters / 1000 : Number((steps * 0.00068).toFixed(2));
  return {
    steps,
    calories,
    distanceKm,
    debug: `stepsStd=${stepsStd}, calStd=${calStd}, distM=${distMeters}`
  };
}

function decodeActivityPacket(fullPkt, cmd, key, payload) {
  activityState.lastRawPacket = { fullPkt, cmd, key, payload };
  const mode = decoderMode.value;
  let steps = activityState.steps;
  let distanceKm = activityState.distanceKm;
  let calories = activityState.calories;
  let dateLabel = new Date().toLocaleDateString('es-CO');
  let parsed = false;
  const notes = [];

  if (key === 0x02 && payload.length >= 12) {
    // Bytes 0..1: Fecha empaquetada FitPro (year 7b | month 4b | day 5b)
    const d16 = (payload[0] << 8) | payload[1];
    const year = 2000 + ((d16 >> 9) & 0x7F);
    const month = (d16 >> 5) & 0x0F;
    const day = d16 & 0x1F;
    dateLabel = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const declaredCount = (payload[2] << 8) | payload[3];
    const availableBlocks = Math.floor((payload.length - 4) / 8);
    const blocksToRead = Math.max(1, Math.min(declaredCount || availableBlocks, availableBlocks));

    let totalSteps = 0;
    let totalCal = 0;
    let totalDistKm = 0;

    for (let i = 0; i < blocksToRead; i++) {
      const offset = 4 + i * 8;
      const rec = payload.slice(offset, offset + 8);
      const res = decodeSingle8ByteBlock(rec, mode);
      totalSteps += res.steps;
      totalCal += res.calories;
      totalDistKm += res.distanceKm;
      notes.push(`Bloque #${i + 1}: ${res.debug}`);
    }

    steps = totalSteps;
    calories = totalCal;
    distanceKm = Number(totalDistKm.toFixed(2));
    parsed = true;
    notes.unshift(`Modo: ${mode === 'ly716' ? 'LY716 (V20400)' : 'FitPro Estándar'} | Bloques leídos: ${blocksToRead}`);
  } else if ((key === 0x06 || key === 0x0B || key === 0x01 || key === 0x08) && payload.length >= 6) {
    // Resumen en tiempo real: soporta formatos de 12B (3x uint32), 8B y 6B (3x uint16)
    if (payload.length >= 12) {
      const v0 = ((payload[0] << 24) | (payload[1] << 16) | (payload[2] << 8) | payload[3]) >>> 0;
      const v1 = ((payload[4] << 24) | (payload[5] << 16) | (payload[6] << 8) | payload[7]) >>> 0;
      const v2 = ((payload[8] << 24) | (payload[9] << 16) | (payload[10] << 8) | payload[11]) >>> 0;
      steps = v0;
      distanceKm = Number((v1 > 100 ? v1 / 1000 : v1 / 10).toFixed(2));
      calories = v2;
      notes.push(`Resumen en vivo 12B (clave 0x${key.toString(16).toUpperCase()}): u32=[${v0}, ${v1}, ${v2}]`);
    } else {
      const u0 = (payload[0] << 8) | payload[1];
      const u1 = (payload[2] << 8) | payload[3];
      const u2 = (payload[4] << 8) | payload[5];
      steps = u0;
      distanceKm = Number((u1 > 50 ? u1 / 1000 : u1 / 10).toFixed(2));
      calories = u2;
      notes.push(`Resumen en vivo ${payload.length}B (clave 0x${key.toString(16).toUpperCase()}): u16=[${u0}, ${u1}, ${u2}]`);
    }
    parsed = true;
  } else {
    // Cualquier otra subclave de 0x15 se muestra desglosada para diagnóstico inmediato
    const u16s = [];
    for (let i = 0; i + 1 < payload.length; i += 2) {
      u16s.push((payload[i] << 8) | payload[i + 1]);
    }
    notes.push(`Subclave no mapeada 0x${key.toString(16).padStart(2, '0').toUpperCase()} (${payload.length}B)`);
    if (u16s.length > 0) notes.push(`Valores 16-bit BE: [${u16s.join(', ')}]`);
  }

  if (parsed) {
    activityState.steps = steps;
    activityState.distanceKm = distanceKm;
    activityState.calories = calories;
    activityState.dateLabel = dateLabel;

    const labelTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    activityState.history.push({ label: labelTime, steps });
    if (activityState.history.length > 8) activityState.history.shift();
    renderActivityUI();
  }

  packetInspector.textContent = [
    `Trama completa (${fullPkt.length}B): ${bytesToHex(fullPkt)}`,
    `Cmd: 0x${cmd.toString(16).padStart(2, '0').toUpperCase()} | Clave: 0x${key.toString(16).padStart(2, '0').toUpperCase()} | Fecha reloj: ${dateLabel}`,
    ...notes,
    parsed
      ? `Resultado -> Pasos: ${steps} | Distancia: ${distanceKm.toFixed(2)} km | Calorías: ${calories} kcal`
      : 'Copia esta trama en el chat para calibrar esta subclave exacta.'
  ].join('\n');
}

function renderActivityUI() {
  const goal = Math.max(500, settings.stepGoal || 5000);
  const ratio = Math.min(1, activityState.steps / goal);
  const circumference = 2 * Math.PI * 50; // r = 50 -> ~314.16

  stepsValue.textContent = activityState.steps.toLocaleString('es-CO');
  goalValue.textContent = goal.toLocaleString('es-CO');
  distanceValue.textContent = `${activityState.distanceKm.toFixed(2)} km`;
  caloriesValue.textContent = `${activityState.calories} kcal`;
  activityDateBadge.textContent = activityState.dateLabel;
  stepRingFill.style.strokeDashoffset = String(circumference * (1 - ratio));

  chartCount.textContent = `${activityState.history.length} lecturas`;
  if (activityState.history.length === 0) {
    activityChart.innerHTML = '<div class="empty-chart">Camina unos pasos o pulsa "Solicitar datos" para ver el gráfico en vivo.</div>';
    return;
  }

  const maxSteps = Math.max(...activityState.history.map(h => h.steps), 1);
  activityChart.innerHTML = '';
  activityState.history.forEach(item => {
    const col = document.createElement('div');
    col.className = 'bar-col';

    const bar = document.createElement('div');
    bar.className = 'bar-fill';
    const pct = Math.max(10, Math.round((item.steps / maxSteps) * 100));
    bar.style.height = `${pct}%`;
    bar.title = `${item.steps} pasos (${item.label})`;

    const lbl = document.createElement('span');
    lbl.className = 'bar-label';
    lbl.textContent = item.label;

    col.append(bar, lbl);
    activityChart.appendChild(col);
  });
}

// Secuencia multiprueba para activar y solicitar pasos en variantes LY716 / FitPro
async function requestStepsSync(showFeedback = true) {
  if (!isConnected()) return;

  // 1) Solicitud general de sincronización de salud/deporte (0x15 0x07)
  await sendRawBytes(buildFitProPacket(0x15, 0x07, [0x01]), 'Sync salud 0x15/0x07');
  await sleep(350);

  // 2) Activar/pedir lectura de pasos actuales (0x15 0x01)
  await sendRawBytes(buildFitProPacket(0x15, 0x01, [0x01]), 'Pasos actuales 0x15/0x01');
  await sleep(350);

  // 3) Pedir resumen en vivo de pasos/distancia/calorías (0x15 0x06)
  await sendRawBytes(buildFitProPacket(0x15, 0x06, [0x01]), 'Resumen vivo 0x15/0x06');

  if (showFeedback) showToast('Solicitudes de pasos enviadas (revisa Actividad o Consola)');
}

btnSyncSteps.addEventListener('click', () => requestStepsSync(true));

// Botón de prueba usando la trama exacta capturada en tu nRF Connect
btnTestPacket.addEventListener('click', () => {
  const sample = hexToBytes('CD0011150102000C2E2100010010000005480000');
  processCompletePacket(sample);
  showToast('Trama real de tu log decodificada');
});

decoderMode.addEventListener('change', () => {
  if (activityState.lastRawPacket) {
    const { fullPkt, cmd, key, payload } = activityState.lastRawPacket;
    decodeActivityPacket(fullPkt, cmd, key, payload);
  }
});

// -------------------------------------------------------------------------
// 7. MÓDULO DE AJUSTES DEL HARDWARE LY716
// -------------------------------------------------------------------------
function syncSettingsFormFromState() {
  setWristEnable.checked = settings.wristEnable;
  setWristStart.value = settings.wristStart;
  setWristEnd.value = settings.wristEnd;

  setDndEnable.checked = settings.dndEnable;
  setDndStart.value = settings.dndStart;
  setDndEnd.value = settings.dndEnd;

  setSitEnable.checked = settings.sitEnable;
  setSitInterval.value = String(settings.sitInterval);
  setSitStart.value = settings.sitStart;
  setSitEnd.value = settings.sitEnd;
  setSitLunch.checked = settings.sitLunch;

  setTimeFormat.value = String(settings.timeFormat);
  setStepGoal.value = settings.stepGoal;

  weatherCityInput.value = settings.weatherCity;
  chkWeatherAutoConnect.checked = settings.weatherAutoConnect;
  chkWeatherNotify.checked = settings.weatherNotify;
}

function saveSettingsFromForm() {
  settings.wristEnable = setWristEnable.checked;
  settings.wristStart = clampHour(setWristStart.value, 7);
  settings.wristEnd = clampHour(setWristEnd.value, 22);

  settings.dndEnable = setDndEnable.checked;
  settings.dndStart = clampHour(setDndStart.value, 22);
  settings.dndEnd = clampHour(setDndEnd.value, 7);

  settings.sitEnable = setSitEnable.checked;
  settings.sitInterval = parseInt(setSitInterval.value, 10) || 60;
  settings.sitStart = clampHour(setSitStart.value, 9);
  settings.sitEnd = clampHour(setSitEnd.value, 18);
  settings.sitLunch = setSitLunch.checked;

  settings.timeFormat = parseInt(setTimeFormat.value, 10) === 1 ? 1 : 0;
  settings.stepGoal = Math.max(1000, parseInt(setStepGoal.value, 10) || 5000);
  settings.weatherAutoConnect = chkWeatherAutoConnect.checked;
  settings.weatherNotify = chkWeatherNotify.checked;

  saveStorage(STORAGE.SETTINGS, settings);
  renderActivityUI();
}

async function sendSyncTime() {
  const now = new Date();
  const year   = (now.getFullYear() - 2000) & 0x3F;
  const month  = (now.getMonth() + 1) & 0x0F;
  const day    = now.getDate() & 0x1F;
  const hour   = now.getHours() & 0x1F;
  const minute = now.getMinutes() & 0x3F;
  const second = now.getSeconds() & 0x3F;

  const packed = (
    (year << 26) | (month << 22) | (day << 17) |
    (hour << 12) | (minute << 6) | second
  ) >>> 0;

  const pkt = buildFitProPacket(0x12, 0x01, [
    (packed >>> 24) & 0xFF,
    (packed >>> 16) & 0xFF,
    (packed >>> 8) & 0xFF,
    packed & 0xFF
  ]);
  await sendRawBytes(pkt, 'Hora');
}

async function sendEnablePermissions() {
  const pkt = buildFitProPacket(0x12, 0x07, [1, 1, 1, 1, 1, 1, 1, 1]);
  await sendRawBytes(pkt, 'Permisos notif');
}

async function sendWristWakeSetting() {
  saveSettingsFromForm();
  const payload = [
    0x00,
    settings.wristEnable ? 0x01 : 0x00,
    settings.wristStart & 0xFF,
    settings.wristEnd & 0xFF,
    0x00
  ];
  const pkt = buildFitProPacket(0x12, 0x09, payload);
  await sendRawBytes(pkt, 'Girar muñeca');
}

async function sendDndSetting() {
  saveSettingsFromForm();
  const payload = [
    0x00,
    settings.dndEnable ? 0x01 : 0x00,
    settings.dndStart & 0xFF,
    settings.dndEnd & 0xFF,
    0x00
  ];
  const pkt = buildFitProPacket(0x12, 0x0A, payload);
  await sendRawBytes(pkt, 'No Molestar');
}

async function sendSedentarySetting() {
  saveSettingsFromForm();
  const intervalBlocks = Math.max(1, Math.round(settings.sitInterval / 15));
  const payload = [
    0x00,
    settings.sitEnable ? 0x01 : 0x00,
    settings.sitLunch ? 0x01 : 0x00,
    intervalBlocks & 0xFF,
    settings.sitStart & 0xFF,
    settings.sitEnd & 0xFF,
    0x7F,
    0x00
  ];
  const pkt = buildFitProPacket(0x12, 0x05, payload);
  await sendRawBytes(pkt, 'Sedentarismo');
}

async function sendTimeFormatSetting() {
  saveSettingsFromForm();
  const pkt = buildFitProPacket(0x12, 0x11, [settings.timeFormat & 0xFF]);
  await sendRawBytes(pkt, settings.timeFormat === 1 ? 'Formato 12h' : 'Formato 24h');
}

async function sendStepGoalSetting() {
  saveSettingsFromForm();
  const g = settings.stepGoal >>> 0;
  const pkt = buildFitProPacket(0x12, 0x03, [
    (g >>> 24) & 0xFF,
    (g >>> 16) & 0xFF,
    (g >>> 8) & 0xFF,
    g & 0xFF
  ]);
  await sendRawBytes(pkt, `Meta ${g} pasos`);
}

btnApplyWrist.addEventListener('click', async () => {
  await sendWristWakeSetting();
  showToast('Ajuste de giro de muñeca enviado');
});

btnApplyDnd.addEventListener('click', async () => {
  await sendDndSetting();
  showToast('Modo No Molestar enviado');
});

btnApplySit.addEventListener('click', async () => {
  await sendSedentarySetting();
  showToast('Recordatorio de sedentarismo enviado');
});

btnApplyFormat.addEventListener('click', async () => {
  await sendTimeFormatSetting();
  showToast('Formato de hora enviado');
});

btnApplyGoal.addEventListener('click', async () => {
  await sendStepGoalSetting();
  showToast('Meta de pasos guardada');
});

btnSyncTime.addEventListener('click', async () => {
  await sendSyncTime();
  showToast('Hora sincronizada');
});

btnApplyAllSettings.addEventListener('click', async () => {
  await sendSyncTime();
  await sendWristWakeSetting();
  await sendDndSetting();
  await sendSedentarySetting();
  await sendTimeFormatSetting();
  await sendStepGoalSetting();
  showToast('Todos los ajustes fueron enviados al reloj');
});

// -------------------------------------------------------------------------
// 8. MÓDULO DE ALARMAS NATIVAS OFFLINE (MEMORIA DEL RELOJ — KEY 0x02)
// -------------------------------------------------------------------------
const DAY_NAMES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

document.querySelectorAll('.day-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const bit = parseInt(chip.dataset.bit, 10);
    if (selectedAlarmDays.has(bit)) {
      selectedAlarmDays.delete(bit);
      chip.classList.remove('selected');
    } else {
      selectedAlarmDays.add(bit);
      chip.classList.add('selected');
    }
  });
});

function formatDaysMask(mask) {
  if (mask === 0) return 'Solo una vez';
  if (mask === 0x7F) return 'Todos los días';
  if (mask === 0x1F) return 'Lunes a viernes';
  const active = [];
  for (let i = 0; i < 7; i++) {
    if (mask & (1 << i)) active.push(DAY_NAMES[i]);
  }
  return active.join(' · ');
}

function renderAlarms() {
  alarmCountBadge.textContent = `${alarms.length} / 8`;
  alarmList.innerHTML = '';

  if (alarms.length === 0) {
    alarmList.innerHTML = '<div class="empty-state">No hay alarmas creadas. Agrega una abajo y pulsa "Guardar alarmas en el reloj".</div>';
    return;
  }

  alarms.forEach((alarm, index) => {
    const row = document.createElement('div');
    row.className = 'list-item';

    const info = document.createElement('div');
    info.className = 'list-item-info';

    const timeEl = document.createElement('div');
    timeEl.className = 'alarm-time-big';
    timeEl.textContent = `${String(alarm.hour).padStart(2, '0')}:${String(alarm.minute).padStart(2, '0')}`;

    const sub = document.createElement('div');
    sub.className = 'list-item-sub';
    sub.textContent = `${alarm.label || `Alarma #${index + 1}`} · ${formatDaysMask(alarm.daysMask)}`;

    info.append(timeEl, sub);

    const actions = document.createElement('div');
    actions.className = 'list-item-actions';

    const sw = document.createElement('label');
    sw.className = 'switch';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = alarm.enabled;
    chk.addEventListener('change', () => {
      alarm.enabled = chk.checked;
      saveStorage(STORAGE.ALARMS, alarms);
    });
    const sl = document.createElement('span');
    sl.className = 'slider';
    sw.append(chk, sl);

    const btnDel = document.createElement('button');
    btnDel.className = 'btn secondary btn-mini';
    btnDel.textContent = '✕';
    btnDel.title = 'Eliminar alarma';
    btnDel.addEventListener('click', () => {
      alarms = alarms.filter(a => a.id !== alarm.id);
      saveStorage(STORAGE.ALARMS, alarms);
      renderAlarms();
    });

    actions.append(sw, btnDel);
    row.append(info, actions);
    alarmList.appendChild(row);
  });
}

btnAddAlarm.addEventListener('click', () => {
  if (alarms.length >= 8) {
    showToast('El hardware LY716 soporta máximo 8 alarmas');
    return;
  }
  const timeStr = alarmTime.value;
  if (!timeStr) {
    showToast('Selecciona una hora');
    return;
  }
  const [hStr, mStr] = timeStr.split(':');
  let mask = 0;
  selectedAlarmDays.forEach(bit => { mask |= (1 << bit); });

  alarms.push({
    id: `al_${Date.now()}`,
    hour: parseInt(hStr, 10),
    minute: parseInt(mStr, 10),
    daysMask: mask,
    label: alarmLabel.value.trim(),
    enabled: true
  });

  saveStorage(STORAGE.ALARMS, alarms);
  alarmLabel.value = '';
  selectedAlarmDays.clear();
  document.querySelectorAll('.day-chip').forEach(c => c.classList.remove('selected'));
  renderAlarms();
  showToast('Alarma añadida (pulsa "Guardar alarmas en el reloj")');
});

btnSyncAlarms.addEventListener('click', async () => {
  const activeAlarms = alarms.filter(a => a.enabled).slice(0, 8);
  const now = new Date();
  const payload = [];

  activeAlarms.forEach((alarm, idx) => {
    const year  = (now.getFullYear() - 2000) & 0x3F;
    const month = (now.getMonth() + 1) & 0x0F;
    const day   = now.getDate() & 0x1F;
    const hour  = alarm.hour & 0x1F;
    const min   = alarm.minute & 0x3F;
    const id3   = idx & 0x07;

    const packed = (
      (year << 26) |
      (month << 22) |
      (day << 17) |
      (hour << 12) |
      (min << 6) |
      (id3 << 3)
    ) >>> 0;

    const repeatByte = alarm.daysMask === 0 ? 0x00 : (0x80 | (alarm.daysMask & 0x7F));

    payload.push(
      (packed >>> 24) & 0xFF,
      (packed >>> 16) & 0xFF,
      (packed >>> 8) & 0xFF,
      packed & 0xFF,
      repeatByte
    );
  });

  const pkt = buildFitProPacket(0x12, 0x02, payload);
  await sendRawBytes(pkt, `Alarmas (${activeAlarms.length} activas)`);
  showToast(
    activeAlarms.length > 0
      ? `${activeAlarms.length} alarma(s) grabada(s) en la memoria del reloj`
      : 'Alarmas borradas del reloj'
  );
});

// -------------------------------------------------------------------------
// 9. MÓDULO DE CLIMA AUTOMÁTICO (OPEN-METEO SIN REGISTRO)
// -------------------------------------------------------------------------
function mapWmoCodeToWatch(wmoCode) {
  if (wmoCode === 0) return { desc: 'Despejado', emoji: '☀️', watchCode: 0x01 };
  if (wmoCode <= 3) return { desc: 'Parcialmente nublado', emoji: '⛅', watchCode: 0x02 };
  if (wmoCode === 45 || wmoCode === 48) return { desc: 'Niebla', emoji: '🌫️', watchCode: 0x02 };
  if (wmoCode >= 51 && wmoCode <= 67) return { desc: 'Lluvia', emoji: '🌧️', watchCode: 0x03 };
  if (wmoCode >= 71 && wmoCode <= 77) return { desc: 'Nieve', emoji: '❄️', watchCode: 0x04 };
  if (wmoCode >= 80 && wmoCode <= 82) return { desc: 'Chubascos', emoji: '🌦️', watchCode: 0x03 };
  if (wmoCode >= 95) return { desc: 'Tormenta', emoji: '⛈️', watchCode: 0x03 };
  return { desc: 'Nublado', emoji: '☁️', watchCode: 0x02 };
}

function renderWeatherUI() {
  if (!weatherData) return;
  weatherIcon.textContent = weatherData.emoji;
  weatherTemp.textContent = `${weatherData.temp}°C`;
  weatherDesc.textContent = weatherData.desc;
  weatherMeta.textContent = `${weatherData.city} · Mín ${weatherData.min}° / Máx ${weatherData.max}°`;
  weatherUpdatedBadge.textContent = weatherData.updatedAt;
}

async function fetchWeatherByCoords(lat, lon, cityLabel) {
  try {
    weatherUpdatedBadge.textContent = 'Consultando...';
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Error consultando Open-Meteo');
    const data = await res.json();

    const temp = Math.round(data.current.temperature_2m);
    const code = data.current.weather_code;
    const max = Math.round(data.daily.temperature_2m_max[0]);
    const min = Math.round(data.daily.temperature_2m_min[0]);
    const mapped = mapWmoCodeToWatch(code);

    weatherData = {
      city: cityLabel,
      temp,
      min,
      max,
      wmoCode: code,
      watchCode: mapped.watchCode,
      desc: mapped.desc,
      emoji: mapped.emoji,
      updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    settings.weatherCity = cityLabel;
    settings.weatherLat = lat;
    settings.weatherLon = lon;
    saveStorage(STORAGE.SETTINGS, settings);
    saveStorage(STORAGE.WEATHER, weatherData);

    renderWeatherUI();
updateWatchfaceResolution();
setInterval(() => {
  if (wfState.showPreviewClock && !wfState.uploading) {
    renderWatchfaceCanvas(wfCtx, true);
  }
}, 30000);
    addLog(`Clima obtenido (${cityLabel}): ${temp}°C ${mapped.desc} (Mín ${min}° / Máx ${max}°).`);
    return true;
  } catch (err) {
    weatherUpdatedBadge.textContent = 'Error';
    addLog(`Error consultando clima: ${err.message}`);
    showToast('No se pudo consultar el clima');
    return false;
  }
}

async function fetchWeatherByCityName(cityName) {
  try {
    const clean = cityName.trim();
    if (!clean) return;
    weatherUpdatedBadge.textContent = 'Buscando ciudad...';
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(clean)}&count=1&language=es&format=json`;
    const res = await fetch(geoUrl);
    const data = await res.json();
    if (!data.results || data.results.length === 0) {
      showToast('Ciudad no encontrada');
      weatherUpdatedBadge.textContent = 'No encontrada';
      return;
    }
    const place = data.results[0];
    const label = place.country ? `${place.name}, ${place.country_code || ''}`.replace(/,\s*$/, '') : place.name;
    await fetchWeatherByCoords(place.latitude, place.longitude, label);
    showToast(`Clima actualizado: ${place.name}`);
  } catch (err) {
    addLog(`Error buscando ciudad: ${err.message}`);
    showToast('Error al buscar ciudad');
  }
}

async function sendWeatherToWatch(showFeedback = true) {
  if (!weatherData) {
    const ok = await fetchWeatherByCoords(settings.weatherLat, settings.weatherLon, settings.weatherCity);
    if (!ok) return;
  }

  const toSignedByte = v => (v < 0 ? 256 + v : v) & 0xFF;

  const nativeWeatherPkt = buildFitProPacket(0x12, 0x20, [
    toSignedByte(weatherData.temp),
    toSignedByte(weatherData.min),
    toSignedByte(weatherData.max),
    weatherData.watchCode & 0xFF
  ]);
  await sendRawBytes(nativeWeatherPkt, 'Clima nativo 0x20');

  if (chkWeatherNotify.checked) {
    await sleep(450);
    const summary = `Clima ${weatherData.temp}C ${weatherData.desc} (${weatherData.min}-${weatherData.max}C)`;
    await sendNotificationToWatch(summary, 1);
  }

  if (showFeedback) showToast('Clima enviado al reloj');
}

btnFetchWeather.addEventListener('click', () => {
  fetchWeatherByCityName(weatherCityInput.value);
});

btnUseGps.addEventListener('click', () => {
  if (!navigator.geolocation) {
    showToast('Tu navegador no soporta GPS');
    return;
  }
  weatherUpdatedBadge.textContent = 'Obteniendo GPS...';
  navigator.geolocation.getCurrentPosition(
    async pos => {
      const { latitude, longitude } = pos.coords;
      await fetchWeatherByCoords(latitude, longitude, 'Mi ubicación GPS');
      showToast('Clima actualizado con tu GPS');
    },
    err => {
      weatherUpdatedBadge.textContent = 'GPS denegado';
      showToast(`No se obtuvo GPS: ${err.message}`);
    },
    { timeout: 10000 }
  );
});

chkWeatherAutoConnect.addEventListener('change', saveSettingsFromForm);
chkWeatherNotify.addEventListener('change', saveSettingsFromForm);

btnSendWeather.addEventListener('click', () => sendWeatherToWatch(true));

// -------------------------------------------------------------------------
// 10. MENSAJES, SONIDO Y CONSOLA HEXADECIMAL
// -------------------------------------------------------------------------
async function sendNotificationToWatch(rawText, iconId = 1) {
  const clean = cleanAsciiForWatch(rawText);
  if (!clean) {
    showToast('Escribe letras o números estándar');
    return;
  }
  const textBytes = new TextEncoder().encode(clean);
  const pkt = buildFitProPacket(0x12, 0x12, [iconId & 0xFF, 0x01, ...textBytes]);
  await sendRawBytes(pkt, `Notif: "${clean}"`);
}

btnFind.addEventListener('click', async () => {
  const pkt = buildFitProPacket(0x12, 0x0B, [0x01]);
  await sendRawBytes(pkt, 'Hacer sonar');
  showToast('Señal de sonido enviada');
});

btnPerms.addEventListener('click', async () => {
  await sendEnablePermissions();
  showToast('Permisos de notificación reactivados');
});

btnSendMsg.addEventListener('click', async () => {
  await sendNotificationToWatch(msgInput.value, parseInt(appIcon.value, 10));
  showToast('Mensaje enviado al reloj');
});

btnSendHex.addEventListener('click', async () => {
  try {
    const bytes = hexToBytes(hexInput.value);
    await sendRawBytes(bytes, 'Manual Hex');
  } catch (err) {
    addLog(err.message);
    showToast(err.message);
  }
});

btnClearLog.addEventListener('click', () => {
  logBox.textContent = 'Consola limpia.\n';
});

// -------------------------------------------------------------------------
// 11. NAVEGACIÓN POR PESTAÑAS Y RELOJ EN VIVO
// -------------------------------------------------------------------------
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(target).classList.add('active');
  });
});

setInterval(() => {
  clockLive.textContent = new Date().toLocaleTimeString();
}, 1000);

// -------------------------------------------------------------------------
// 11B. FASE 2: WATCHFACE STUDIO (CANVAS 2D + RGB565 + TRANSFERENCIA BLE)
// -------------------------------------------------------------------------
const wfCanvas = document.getElementById('wfCanvas');
const wfCtx = wfCanvas.getContext('2d', { willReadFrequently: true });
const wfResLabel = document.getElementById('wfResLabel');
const wfSizeLabel = document.getElementById('wfSizeLabel');

const wfImageInput = document.getElementById('wfImageInput');
const wfFileName = document.getElementById('wfFileName');
const wfZoom = document.getElementById('wfZoom');
const wfZoomVal = document.getElementById('wfZoomVal');
const btnWfCenterImg = document.getElementById('btnWfCenterImg');
const btnWfClearImg = document.getElementById('btnWfClearImg');

const wfGradColor1 = document.getElementById('wfGradColor1');
const wfGradColor2 = document.getElementById('wfGradColor2');
const wfGradAngle = document.getElementById('wfGradAngle');
const wfGradAngleVal = document.getElementById('wfGradAngleVal');

const wfPatternType = document.getElementById('wfPatternType');
const wfGraphicBg = document.getElementById('wfGraphicBg');
const wfGraphicAccent = document.getElementById('wfGraphicAccent');
const wfPatternDensity = document.getElementById('wfPatternDensity');
const wfPatternDensityVal = document.getElementById('wfPatternDensityVal');

const wfBrightness = document.getElementById('wfBrightness');
const wfBrightnessVal = document.getElementById('wfBrightnessVal');
const wfContrast = document.getElementById('wfContrast');
const wfContrastVal = document.getElementById('wfContrastVal');
const wfSaturation = document.getElementById('wfSaturation');
const wfSaturationVal = document.getElementById('wfSaturationVal');
const wfVignette = document.getElementById('wfVignette');
const wfVignetteVal = document.getElementById('wfVignetteVal');

const wfDigitColor = document.getElementById('wfDigitColor');
const wfShowPreviewClock = document.getElementById('wfShowPreviewClock');

const wfResPreset = document.getElementById('wfResPreset');
const wfCustomResRow = document.getElementById('wfCustomResRow');
const wfCustomW = document.getElementById('wfCustomW');
const wfCustomH = document.getElementById('wfCustomH');
const wfByteOrder = document.getElementById('wfByteOrder');
const wfChannelSelect = document.getElementById('wfChannelSelect');
const wfChunkSize = document.getElementById('wfChunkSize');
const wfDelayMs = document.getElementById('wfDelayMs');
const wfHeaderHex = document.getElementById('wfHeaderHex');
const wfFooterHex = document.getElementById('wfFooterHex');
const wfWaitAck = document.getElementById('wfWaitAck');

const wfUploadStatus = document.getElementById('wfUploadStatus');
const wfUploadPct = document.getElementById('wfUploadPct');
const wfProgressFill = document.getElementById('wfProgressFill');
const wfUploadMeta = document.getElementById('wfUploadMeta');
const wfHexPreview = document.getElementById('wfHexPreview');

const btnWfPack = document.getElementById('btnWfPack');
const btnWfDownloadBin = document.getElementById('btnWfDownloadBin');
const btnWfUploadBle = document.getElementById('btnWfUploadBle');
const btnWfSimulate = document.getElementById('btnWfSimulate');
const btnWfCancelUpload = document.getElementById('btnWfCancelUpload');

const wfState = {
  mode: 'image',      // 'image' | 'gradient' | 'graphic'
  width: 240,
  height: 280,
  img: null,
  imgZoom: 1,
  imgOffsetX: 0,
  imgOffsetY: 0,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  gradC1: '#0f172a',
  gradC2: '#0284c7',
  gradAngle: 135,
  patternType: 'rings',
  graphicBg: '#0b1120',
  graphicAccent: '#38bdf8',
  patternDensity: 6,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  vignette: 20,
  clockPos: 'top',    // 'top' | 'bottom' | 'left' | 'right'
  digitColor: '#ffffff',
  showPreviewClock: true,
  packedBytes: null,
  uploading: false,
  cancelRequested: false
};

// Cambia resolución del lienzo y actualiza indicadores de tamaño RGB565
function updateWatchfaceResolution() {
  let w = 240;
  let h = 280;
  if (wfResPreset.value === 'custom') {
    wfCustomResRow.style.display = 'grid';
    w = Math.max(80, Math.min(480, parseInt(wfCustomW.value, 10) || 240));
    h = Math.max(80, Math.min(480, parseInt(wfCustomH.value, 10) || 280));
  } else {
    wfCustomResRow.style.display = 'none';
    const [rw, rh] = wfResPreset.value.split('x').map(n => parseInt(n, 10));
    w = rw;
    h = rh;
  }

  wfState.width = w;
  wfState.height = h;
  wfCanvas.width = w;
  wfCanvas.height = h;

  const totalBytes = w * h * 2; // 2 bytes por píxel en formato RGB565
  wfResLabel.textContent = `${w} × ${h} px`;
  wfSizeLabel.textContent = `${(totalBytes / 1024).toFixed(1)} KB (RGB565)`;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
}

// Dibuja el fondo limpio (con filtros) y opcionalmente la hora de vista previa
function renderWatchfaceCanvas(ctx, drawClockOverlay = true) {
  const w = wfState.width;
  const h = wfState.height;

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Aplicamos brillo, contraste y saturación reales del Canvas 2D
  ctx.filter = `brightness(${wfState.brightness}%) contrast(${wfState.contrast}%) saturate(${wfState.saturation}%)`;

  if (wfState.mode === 'image' && wfState.img) {
    // Fondo oscuro por si el usuario hace zoom menor al 100%
    ctx.fillStyle = '#050810';
    ctx.fillRect(0, 0, w, h);

    const img = wfState.img;
    // Escalado tipo "cover" + zoom manual
    const baseScale = Math.max(w / img.width, h / img.height);
    const drawW = img.width * baseScale * wfState.imgZoom;
    const drawH = img.height * baseScale * wfState.imgZoom;
    const drawX = (w - drawW) / 2 + wfState.imgOffsetX;
    const drawY = (h - drawH) / 2 + wfState.imgOffsetY;
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
  } else if (wfState.mode === 'gradient' || (wfState.mode === 'image' && !wfState.img)) {
    const rad = (wfState.gradAngle * Math.PI) / 180;
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.hypot(w, h) / 2;
    const x0 = cx - Math.cos(rad) * r;
    const y0 = cy - Math.sin(rad) * r;
    const x1 = cx + Math.cos(rad) * r;
    const y1 = cy + Math.sin(rad) * r;

    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, wfState.gradC1);
    grad.addColorStop(1, wfState.gradC2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Indicación sutil si está en modo imagen sin archivo cargado (solo en vista previa)
    if (wfState.mode === 'image' && !wfState.img && drawClockOverlay) {
      ctx.filter = 'none';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Carga una imagen o elige', w / 2, h * 0.56);
      ctx.fillText('Degradado / Gráfico', w / 2, h * 0.63);
    }
  } else if (wfState.mode === 'graphic') {
    drawGraphicComposition(ctx, w, h);
  }

  // Quitamos filtro para dibujar la viñeta suave
  ctx.filter = 'none';

  if (wfState.vignette > 0) {
    const vig = ctx.createRadialGradient(
      w / 2, h / 2, Math.min(w, h) * 0.25,
      w / 2, h / 2, Math.max(w, h) * 0.78
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${(wfState.vignette / 100).toFixed(2)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  // Capa de vista previa de la hora (NUNCA se incluye al empaquetar RGB565)
  if (drawClockOverlay) {
    drawPreviewClockOverlay(ctx, w, h);
  }

  ctx.restore();
}

function drawGraphicComposition(ctx, w, h) {
  ctx.fillStyle = wfState.graphicBg;
  ctx.fillRect(0, 0, w, h);

  const count = wfState.patternDensity;
  const accent = wfState.graphicAccent;
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;

  if (wfState.patternType === 'rings') {
    const cx = w / 2;
    const cy = h * 0.55;
    const maxR = Math.hypot(w, h) * 0.65;
    for (let i = 1; i <= count; i++) {
      ctx.globalAlpha = 0.14 + (i / count) * 0.55;
      ctx.lineWidth = i % 2 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, (maxR / count) * i, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (wfState.patternType === 'grid') {
    const step = Math.max(14, Math.round(w / count));
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.35;
    for (let x = step; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = step; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // Destello inferior estilo synthwave
    ctx.globalAlpha = 0.28;
    const glow = ctx.createRadialGradient(w / 2, h * 0.75, 10, w / 2, h * 0.75, w * 0.6);
    glow.addColorStop(0, accent);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  } else if (wfState.patternType === 'waves') {
    for (let i = 0; i < count; i++) {
      ctx.globalAlpha = 0.18 + (i / count) * 0.6;
      ctx.lineWidth = 2.5;
      const baseY = (h / (count + 1)) * (i + 1);
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) {
        const y = baseY + Math.sin((x / w) * Math.PI * 2 + i * 0.7) * 16;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (wfState.patternType === 'bauhaus') {
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(w * 0.78, h * 0.28, w * 0.28, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.25;
    ctx.fillRect(w * 0.08, h * 0.45, w * 0.52, h * 0.44);

    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 4;
    for (let i = 0; i < Math.min(count, 8); i++) {
      const y = h * 0.52 + i * 14;
      ctx.beginPath();
      ctx.moveTo(w * 0.14, y);
      ctx.lineTo(w * 0.86, y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function drawPreviewClockOverlay(ctx, w, h) {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;
  const days = ['DOM', 'LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB'];
  const dateStr = `${days[now.getDay()]} ${String(now.getDate()).padStart(2, '0')}`;

  ctx.save();
  ctx.fillStyle = wfState.digitColor;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 8;

  const fontSize = Math.round(w * 0.22);
  const subSize = Math.round(w * 0.075);

  if (wfState.clockPos === 'top') {
    ctx.textAlign = 'center';
    ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
    ctx.fillText(timeStr, w / 2, h * 0.24);
    ctx.font = `600 ${subSize}px system-ui, sans-serif`;
    ctx.fillText(dateStr, w / 2, h * 0.34);
  } else if (wfState.clockPos === 'bottom') {
    ctx.textAlign = 'center';
    ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
    ctx.fillText(timeStr, w / 2, h * 0.80);
    ctx.font = `600 ${subSize}px system-ui, sans-serif`;
    ctx.fillText(dateStr, w / 2, h * 0.90);
  } else if (wfState.clockPos === 'left') {
    ctx.textAlign = 'left';
    ctx.font = `800 ${Math.round(fontSize * 0.92)}px system-ui, sans-serif`;
    ctx.fillText(hh, w * 0.10, h * 0.44);
    ctx.fillText(mm, w * 0.10, h * 0.64);
    ctx.font = `600 ${subSize}px system-ui, sans-serif`;
    ctx.fillText(dateStr, w * 0.10, h * 0.74);
  } else if (wfState.clockPos === 'right') {
    ctx.textAlign = 'right';
    ctx.font = `800 ${Math.round(fontSize * 0.92)}px system-ui, sans-serif`;
    ctx.fillText(hh, w * 0.90, h * 0.44);
    ctx.fillText(mm, w * 0.90, h * 0.64);
    ctx.font = `600 ${subSize}px system-ui, sans-serif`;
    ctx.fillText(dateStr, w * 0.90, h * 0.74);
  }

  ctx.restore();
}

// Convierte el fondo limpio (sin hora superpuesta) a arreglo binario RGB565
function packCanvasToRGB565() {
  const w = wfState.width;
  const h = wfState.height;
  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const octx = offscreen.getContext('2d', { willReadFrequently: true });

  // Dibujamos SIN los dígitos de vista previa para no quemarlos en el fondo
  renderWatchfaceCanvas(octx, false);

  const imgData = octx.getImageData(0, 0, w, h).data;
  const pixelCount = w * h;
  const out = new Uint8Array(pixelCount * 2);
  const bigEndian = wfByteOrder.value === 'be';

  for (let i = 0, p = 0; i < imgData.length; i += 4, p += 2) {
    const r = imgData[i];
    const g = imgData[i + 1];
    const b = imgData[i + 2];

    // Empaquetado 16-bit: RRRRRGGG GGGBBBBB (5 bits R, 6 bits G, 5 bits B)
    const rgb565 = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);

    if (bigEndian) {
      out[p] = (rgb565 >> 8) & 0xFF;     // Byte alto primero (MSB)
      out[p + 1] = rgb565 & 0xFF;        // Byte bajo después (LSB)
    } else {
      out[p] = rgb565 & 0xFF;            // Byte bajo primero (LSB)
      out[p + 1] = (rgb565 >> 8) & 0xFF; // Byte alto después (MSB)
    }
  }

  wfState.packedBytes = out;
  btnWfDownloadBin.disabled = false;

  const chunk = parseInt(wfChunkSize.value, 10) || 180;
  const delay = Math.max(5, parseInt(wfDelayMs.value, 10) || 18);
  const totalPackets = Math.ceil(out.length / chunk);
  const estSeconds = Math.max(1, Math.round((totalPackets * delay) / 1000));

  const posMap = { top: '0x00 (Arriba)', bottom: '0x01 (Abajo)', left: '0x02 (Izq)', right: '0x03 (Der)' };
  const sampleHex = bytesToHex(out.slice(0, 16));

  wfHexPreview.textContent = [
    `Binario RGB565 generado: ${out.length.toLocaleString('es-CO')} bytes (${(out.length / 1024).toFixed(1)} KB)`,
    `Resolución: ${w}×${h} | Orden: ${bigEndian ? 'Big-Endian (MSB)' : 'Little-Endian (LSB)'}`,
    `Hora: ${posMap[wfState.clockPos]} | Color: ${wfState.digitColor.toUpperCase()}`,
    `Paquetes estimados: ${totalPackets} bloques de ${chunk}B (~${estSeconds}s)`,
    `Primeros 16 bytes: ${sampleHex}`
  ].join('\n');

  wfUploadStatus.textContent = 'Binario RGB565 listo';
  wfUploadPct.textContent = '0%';
  wfProgressFill.style.width = '0%';
  wfUploadMeta.textContent = `Paquetes: 0 / ${totalPackets} · Velocidad: -- KB/s · Respuestas 0xFF11: ${bleState.fastRxCount}`;

  return out;
}

// Notificaciones que llegan por 0xFF11 durante la subida de esferas
function onFastChannelNotification(bytes) {
  if (bleState.fastAckResolver) {
    const resolve = bleState.fastAckResolver;
    bleState.fastAckResolver = null;
    resolve(bytes);
  }
}

function waitForFastAck(timeoutMs = 1500) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      bleState.fastAckResolver = null;
      resolve(null);
    }, timeoutMs);
    bleState.fastAckResolver = bytes => {
      clearTimeout(timer);
      resolve(bytes);
    };
  });
}

// Transferencia controlada de esfera por BLE (o en modo simulación sin riesgo)
async function runWatchfaceTransfer(simulateOnly = false) {
  if (wfState.uploading) return;

  const bytes = packCanvasToRGB565();
  const chunkSize = parseInt(wfChunkSize.value, 10) || 180;
  const delayMs = Math.max(5, parseInt(wfDelayMs.value, 10) || 18);
  const totalPackets = Math.ceil(bytes.length / chunkSize);

  let targetChar = null;
  if (!simulateOnly) {
    if (!isConnected()) {
      showToast('Conecta tu reloj primero');
      return;
    }
    if (wfChannelSelect.value === 'ffff') {
      if (!bleState.fastWriteChar) {
        showToast('Canal 0xFFFF no disponible; cambia a UART o reconecta');
        return;
      }
      targetChar = bleState.fastWriteChar;
    } else {
      targetChar = bleState.writeChar;
    }
  }

  wfState.uploading = true;
  wfState.cancelRequested = false;
  btnWfUploadBle.disabled = true;
  btnWfSimulate.disabled = true;
  btnWfCancelUpload.style.display = 'block';

  const startTime = performance.now();
  let bytesSent = 0;

  try {
    // 1) Si el usuario pegó una trama de inicio capturada en Wireshark, se envía primero
    const headerStr = wfHeaderHex.value.trim();
    if (headerStr && !simulateOnly) {
      const headerBytes = hexToBytes(headerStr);
      wfUploadStatus.textContent = 'Enviando trama de inicio...';
      await sendRawBytes(headerBytes, 'Watchface Inicio');
      await sleep(300);
    }

    wfUploadStatus.textContent = simulateOnly
      ? 'Simulando envío RGB565...'
      : `Subiendo vía ${wfChannelSelect.value === 'ffff' ? '0xFF22' : 'UART'}...`;

    for (let pktIdx = 0; pktIdx < totalPackets; pktIdx++) {
      if (wfState.cancelRequested) {
        wfUploadStatus.textContent = 'Transferencia cancelada';
        addLog('Subida de esfera cancelada por el usuario.');
        showToast('Subida cancelada');
        return;
      }

      const start = pktIdx * chunkSize;
      const chunk = bytes.slice(start, start + chunkSize);

      if (!simulateOnly) {
        if (targetChar.properties.writeWithoutResponse) {
          await targetChar.writeValueWithoutResponse(chunk);
        } else {
          await targetChar.writeValueWithResponse(chunk);
        }
      }

      bytesSent += chunk.length;

      // Espera opcional de ACK en 0xFF11 cada bloque de 4 KB si el protocolo lo exige
      if (!simulateOnly && wfWaitAck.checked && bytesSent % 4096 < chunkSize && pktIdx > 0) {
        await waitForFastAck(800);
      }

      // Actualizamos UI cada pocos paquetes para no frenar el navegador
      if (pktIdx % 3 === 0 || pktIdx === totalPackets - 1) {
        const pct = Math.min(100, Math.round((bytesSent / bytes.length) * 100));
        const elapsedSec = Math.max(0.1, (performance.now() - startTime) / 1000);
        const speedKBs = (bytesSent / 1024 / elapsedSec).toFixed(1);

        wfUploadPct.textContent = `${pct}%`;
        wfProgressFill.style.width = `${pct}%`;
        wfUploadMeta.textContent = `Paquetes: ${pktIdx + 1} / ${totalPackets} · Velocidad: ${speedKBs} KB/s · Respuestas 0xFF11: ${bleState.fastRxCount}`;
      }

      await sleep(simulateOnly ? Math.min(delayMs, 8) : delayMs);
    }

    // 2) Trama de cierre opcional capturada en Wireshark
    const footerStr = wfFooterHex.value.trim();
    if (footerStr && !simulateOnly) {
      const footerBytes = hexToBytes(footerStr);
      wfUploadStatus.textContent = 'Enviando trama de cierre...';
      await sleep(200);
      await sendRawBytes(footerBytes, 'Watchface Fin');
    }

    wfUploadStatus.textContent = simulateOnly
      ? 'Simulación completada (100%)'
      : 'Transferencia completada (100%)';
    addLog(
      simulateOnly
        ? `Simulación de esfera completada (${bytes.length} bytes en ${totalPackets} paquetes).`
        : `Esfera enviada (${bytes.length} bytes en ${totalPackets} paquetes).`
    );
    showToast(simulateOnly ? 'Simulación RGB565 completada' : 'Transferencia BLE finalizada');
  } catch (err) {
    wfUploadStatus.textContent = `Error: ${err.message}`;
    addLog(`Error subiendo esfera: ${err.message}`);
    showToast('Error durante la transferencia');
  } finally {
    wfState.uploading = false;
    btnWfCancelUpload.style.display = 'none';
    btnWfSimulate.disabled = false;
    btnWfUploadBle.disabled = !isConnected();
  }
}

// --- Eventos de interacción del Editor Visual ---
document.querySelectorAll('.wf-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    wfState.mode = btn.dataset.wfMode;
    document.querySelectorAll('.wf-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    document.getElementById('wfPanelImage').classList.toggle('active', wfState.mode === 'image');
    document.getElementById('wfPanelGradient').classList.toggle('active', wfState.mode === 'gradient');
    document.getElementById('wfPanelGraphic').classList.toggle('active', wfState.mode === 'graphic');
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

wfImageInput.addEventListener('change', ev => {
  const file = ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      wfState.img = img;
      wfState.imgZoom = 1;
      wfState.imgOffsetX = 0;
      wfState.imgOffsetY = 0;
      wfZoom.value = '100';
      wfZoomVal.textContent = '100%';
      wfFileName.textContent = `✅ ${file.name}`;
      renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
      showToast('Imagen cargada (arrastra sobre el reloj para encuadrar)');
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
});

// Arrastre directo sobre el lienzo del reloj (Mouse + Touch)
wfCanvas.addEventListener('pointerdown', ev => {
  if (wfState.mode !== 'image' || !wfState.img) return;
  wfState.dragging = true;
  wfState.dragStartX = ev.clientX - wfState.imgOffsetX;
  wfState.dragStartY = ev.clientY - wfState.imgOffsetY;
  wfCanvas.setPointerCapture(ev.pointerId);
});

wfCanvas.addEventListener('pointermove', ev => {
  if (!wfState.dragging) return;
  wfState.imgOffsetX = ev.clientX - wfState.dragStartX;
  wfState.imgOffsetY = ev.clientY - wfState.dragStartY;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

wfCanvas.addEventListener('pointerup', () => {
  wfState.dragging = false;
});

wfZoom.addEventListener('input', () => {
  wfState.imgZoom = parseInt(wfZoom.value, 10) / 100;
  wfZoomVal.textContent = `${wfZoom.value}%`;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

btnWfCenterImg.addEventListener('click', () => {
  wfState.imgZoom = 1;
  wfState.imgOffsetX = 0;
  wfState.imgOffsetY = 0;
  wfZoom.value = '100';
  wfZoomVal.textContent = '100%';
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

btnWfClearImg.addEventListener('click', () => {
  wfState.img = null;
  wfImageInput.value = '';
  wfFileName.textContent = '📁 Cargar imagen propia (JPG, PNG, WebP)';
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

// Degradado
[wfGradColor1, wfGradColor2, wfGradAngle].forEach(el => {
  el.addEventListener('input', () => {
    wfState.gradC1 = wfGradColor1.value;
    wfState.gradC2 = wfGradColor2.value;
    wfState.gradAngle = parseInt(wfGradAngle.value, 10);
    wfGradAngleVal.textContent = `${wfState.gradAngle}°`;
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

document.querySelectorAll('.grad-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    wfState.gradC1 = chip.dataset.c1;
    wfState.gradC2 = chip.dataset.c2;
    wfState.gradAngle = parseInt(chip.dataset.ang, 10);
    wfGradColor1.value = wfState.gradC1;
    wfGradColor2.value = wfState.gradC2;
    wfGradAngle.value = String(wfState.gradAngle);
    wfGradAngleVal.textContent = `${wfState.gradAngle}°`;
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

// Composición gráfica
[wfPatternType, wfGraphicBg, wfGraphicAccent, wfPatternDensity].forEach(el => {
  el.addEventListener('input', () => {
    wfState.patternType = wfPatternType.value;
    wfState.graphicBg = wfGraphicBg.value;
    wfState.graphicAccent = wfGraphicAccent.value;
    wfState.patternDensity = parseInt(wfPatternDensity.value, 10);
    wfPatternDensityVal.textContent = String(wfState.patternDensity);
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

// Filtros de imagen
[
  [wfBrightness, wfBrightnessVal, 'brightness'],
  [wfContrast, wfContrastVal, 'contrast'],
  [wfSaturation, wfSaturationVal, 'saturation'],
  [wfVignette, wfVignetteVal, 'vignette']
].forEach(([input, label, key]) => {
  input.addEventListener('input', () => {
    wfState[key] = parseInt(input.value, 10);
    label.textContent = `${wfState[key]}%`;
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

// Posición y color de dígitos
document.querySelectorAll('.pos-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    wfState.clockPos = chip.dataset.pos;
    document.querySelectorAll('.pos-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

wfDigitColor.addEventListener('input', () => {
  wfState.digitColor = wfDigitColor.value;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

document.querySelectorAll('.color-dot').forEach(dotBtn => {
  dotBtn.addEventListener('click', () => {
    wfState.digitColor = dotBtn.dataset.color;
    wfDigitColor.value = wfState.digitColor;
    renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
  });
});

wfShowPreviewClock.addEventListener('change', () => {
  wfState.showPreviewClock = wfShowPreviewClock.checked;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

// Resolución y empaquetado
[wfResPreset, wfCustomW, wfCustomH].forEach(el => {
  el.addEventListener('change', updateWatchfaceResolution);
});

btnWfPack.addEventListener('click', () => {
  packCanvasToRGB565();
  showToast('Esfera convertida a RGB565');
});

btnWfDownloadBin.addEventListener('click', () => {
  const bytes = wfState.packedBytes || packCanvasToRGB565();
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `clocktroller_${wfState.width}x${wfState.height}_${wfByteOrder.value}.bin`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Archivo .bin RGB565 descargado');
});

btnWfUploadBle.addEventListener('click', () => runWatchfaceTransfer(false));
btnWfSimulate.addEventListener('click', () => runWatchfaceTransfer(true));
btnWfCancelUpload.addEventListener('click', () => {
  wfState.cancelRequested = true;
});

// -------------------------------------------------------------------------
// 12. ARRANQUE INICIAL DE CLOCKTROLLER
// -------------------------------------------------------------------------
syncSettingsFormFromState();
renderActivityUI();
renderAlarms();
renderWeatherUI();
