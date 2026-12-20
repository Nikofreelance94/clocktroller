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
  wfAckResolver: null,
  wfAckCount: 0,
  writeQueue: Promise.resolve(),
  lowLevelWriteChain: Promise.resolve(),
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

// Escritor único y serializado sobre 6e400002: impide colisiones "GATT operation already in progress"
function bleWriteSliceSafe(slice) {
  const op = bleState.lowLevelWriteChain.then(async () => {
    if (!isConnected()) throw new Error('Reloj desconectado durante el envío BLE.');
    for (let retry = 0; retry < 4; retry++) {
      try {
        if (bleState.writeChar.properties.writeWithoutResponse) {
          await bleState.writeChar.writeValueWithoutResponse(slice);
        } else {
          await bleState.writeChar.writeValueWithResponse(slice);
        }
        return;
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        if (msg.toLowerCase().includes('in progress') && retry < 3) {
          await sleep(25);
          continue;
        }
        throw err;
      }
    }
  });
  // Mantiene la cadena viva incluso si una escritura falla
  bleState.lowLevelWriteChain = op.catch(() => {});
  return op;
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
        await bleWriteSliceSafe(chunk);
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
  if (!wfState.uploading) addLog(`RELOJ ← ${bytesToHex(chunk)}`);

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

// Envía ACK corto (0xDC) requerido por LY735 usando la cola serializada (sin colisiones GATT)
async function sendHostAck(cmdByte, totalPacketLen) {
  if (!isConnected()) return;
  const ack = new Uint8Array([
    0xDC, 0x00, 0x05,
    cmdByte & 0xFF, 0x01,
    (totalPacketLen >> 8) & 0xFF,
    totalPacketLen & 0xFF,
    0x01
  ]);
  try {
    await bleWriteSliceSafe(ack);
  } catch (err) {
    addLog(`Error enviando ACK 0xDC: ${err.message}`);
  }
}

// Interpreta paquetes completos recibidos desde el reloj
function processCompletePacket(pkt) {
  if (pkt.length < 8 || pkt[0] !== 0xCD) return;

  const cmd = pkt[3];
  const key = pkt[5];
  const valLen = (pkt[6] << 8) | pkt[7];
  const payload = pkt.slice(8, 8 + valLen);

  // 1) Comando 0x20 / Clave 0x01: Confirmación de bloque de esfera (LY735)
  if (cmd === 0x20 && key === 0x01 && payload.length >= 4) {
    const statusCode = ((payload[0] << 24) | (payload[1] << 16) | (payload[2] << 8) | payload[3]) >>> 0;
    bleState.wfAckCount++;
    if (bleState.wfAckResolver) {
      // Durante la subida, el bucle principal hace await sendHostAck(0x20, 12) en orden estricto
      const resolve = bleState.wfAckResolver;
      bleState.wfAckResolver = null;
      resolve({ statusCode, pktLen: pkt.length });
    } else {
      sendHostAck(0x20, pkt.length);
    }
    return;
  }

  // 2) Comando 0x20 / Clave 0x02: Info de pantalla y modelo de esfera (ej. 240x296 LY735)
  if (cmd === 0x20 && key === 0x02 && payload.length >= 15) {
    const w = (payload[2] << 8) | payload[3];
    const h = (payload[4] << 8) | payload[5];
    const chip = new TextDecoder().decode(payload.slice(10, 15)).replace(/\0/g, '').trim();
    sendHostAck(0x20, pkt.length);
    addLog(`Info de esfera detectada (0x20/0x02): ${w}×${h} px · Chip ${chip}`);
    const badge = document.getElementById('wfChannelBadge');
    if (badge) badge.textContent = `LY735 detectado: ${w}×${h} px`;
    return;
  }

  // 3) Comando 0x15: Actividad física y pasos (incluye 0x15/0x0C capturado en tu log!)
  if (cmd === 0x15 || cmd === 0x16 || cmd === 0x17) {
    if (key === 0x0C) {
      sendHostAck(0x15, pkt.length);
    }
    decodeActivityPacket(pkt, cmd, key, payload);
  } else {
    addLog(`Trama recibida: Cmd 0x${cmd.toString(16).toUpperCase()}, Clave 0x${key.toString(16).toUpperCase()} (${valLen}B).`);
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

  // Clave 0x0C (Confirmada en tu btsnoop_hci.log!):
  // Payload 12B: [0..1]=0x0000, [2..5]=Pasos (uint32 BE), [6..9]=Metros (uint32 BE), [10..11]=Kcal (uint16 BE)
  if (key === 0x0C && payload.length >= 12) {
    const rawSteps = ((payload[2] << 24) | (payload[3] << 16) | (payload[4] << 8) | payload[5]) >>> 0;
    const rawMeters = ((payload[6] << 24) | (payload[7] << 16) | (payload[8] << 8) | payload[9]) >>> 0;
    const rawKcal = (payload[10] << 8) | payload[11];

    steps = rawSteps;
    distanceKm = Number((rawMeters / 1000).toFixed(2));
    calories = rawKcal;
    dateLabel = new Date().toLocaleDateString('es-CO');
    parsed = true;
    notes.push(`Protocolo LY735 exacto (0x15/0x0C): ${rawSteps} pasos · ${rawMeters} m · ${rawKcal} kcal`);
  } else if (key === 0x02 && payload.length >= 12) {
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

// Solicitud exacta de pasos confirmada en tu btsnoop_hci.log (CMD 0x15, KEY 0x0D -> responde 0x15/0x0C)
async function requestStepsSync(showFeedback = true) {
  if (!isConnected()) return;

  // Comando real usado por HiWatchPro en tu T900 Ultra 2:
  await sendRawBytes(buildFitProPacket(0x15, 0x0D, [0x01]), 'Pasos en vivo 0x15/0x0D');
  await sleep(250);

  // Consulta de parámetros de pantalla/esfera (0x20/0x02 -> confirma 240x296 LY735)
  await sendRawBytes(buildFitProPacket(0x20, 0x02, []), 'Info esfera 0x20/0x02');

  if (showFeedback) showToast('Pasos actualizados desde tu reloj');
}

btnSyncSteps.addEventListener('click', () => requestStepsSync(true));

// Botón de prueba usando la trama exacta capturada en tu nRF Connect
btnTestPacket.addEventListener('click', () => {
  const sample = hexToBytes('CD001115010C000C0000000000840000005C0002');
  processCompletePacket(sample);
  showToast('Trama real 0x15/0x0C (132 pasos) decodificada');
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

const wfFontStyle = document.getElementById('wfFontStyle');
const wfDayLang = document.getElementById('wfDayLang');
const wfDigitColor = document.getElementById('wfDigitColor');
const wfFontByteOrder = document.getElementById('wfFontByteOrder');
const wfPosByteSlot = document.getElementById('wfPosByteSlot');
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
  height: 296,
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
  fontStyle: 'modern', // 'original' | 'modern' | 'rounded' | 'minimal' | 'retro'
  dayLang: 'es',       // 'es' | 'en'
  digitColor: '#ffffff',
  showPreviewClock: true,
  packedBytes: null,
  uploading: false,
  cancelRequested: false
};

// Cambia resolución del lienzo y actualiza indicadores de tamaño RGB565
function updateWatchfaceResolution() {
  let w = 240;
  let h = 296;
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

// Dibuja la vista previa usando los MISMOS glifos 1-bit 'Xc' que recibirá el reloj (layout real LY735)
function drawPreviewClockOverlay(ctx, w, h) {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  // Orden confirmado en tu captura: 0=MON..5=SAT, 6=SUN
  const dayIdx = (now.getDay() + 6) % 7;

  const glyphSet = generate28GlyphBitmaps();

  // Dibuja un glifo 1-bit (w x h) en (x, y) con el color seleccionado
  const blitGlyph = (g, x, y) => {
    const rb = Math.ceil(g.w / 8);
    ctx.fillStyle = wfState.digitColor;
    for (let row = 0; row < g.h; row++) {
      for (let col = 0; col < g.w; col++) {
        const byteVal = g.bits[row * rb + (col >> 3)];
        if (byteVal & (0x80 >> (col & 7))) {
          ctx.fillRect(Math.round(x + col), Math.round(y + row), 1, 1);
        }
      }
    }
  };

  // Posiciones aproximadas en pantalla 240x296 basadas en tu reloj físico:
  // Bloque fecha (SUN / MM — DD): ancho ~36px, alto ~60px
  // Bloque hora apilada (HH sobre MM): ancho ~64px, alto ~106px
  const padX = Math.round(w * 0.08);
  const topY = Math.round(h * 0.08);
  const botDateY = Math.round(h - 74);
  const botTimeY = Math.round(h - 120);

  let dateX = padX;
  let dateY = topY;
  let timeX = w - padX - 64;
  let timeY = topY;

  if (wfState.clockPos === 'bottom') {
    dateX = padX;
    dateY = botDateY;
    timeX = w - padX - 64;
    timeY = botTimeY;
  } else if (wfState.clockPos === 'left') {
    timeX = padX;
    timeY = topY;
    dateX = w - padX - 38;
    dateY = topY;
  } else if (wfState.clockPos === 'right') {
    timeX = w - padX - 64;
    timeY = botTimeY;
    dateX = padX;
    dateY = topY;
  }

  ctx.save();
  // Día de la semana (G21..G27) + separador (G10) + mes/día (G00..G09)
  blitGlyph(glyphSet[21 + dayIdx], dateX, dateY);
  blitGlyph(glyphSet[10], dateX, dateY + 17);
  blitGlyph(glyphSet[parseInt(mo[0], 10)], dateX + 4, dateY + 23);
  blitGlyph(glyphSet[parseInt(mo[1], 10)], dateX + 18, dateY + 23);
  blitGlyph(glyphSet[parseInt(dd[0], 10)], dateX + 4, dateY + 45);
  blitGlyph(glyphSet[parseInt(dd[1], 10)], dateX + 18, dateY + 45);

  // Hora apilada: HH arriba, MM abajo (G11..G20)
  blitGlyph(glyphSet[11 + parseInt(hh[0], 10)], timeX, timeY);
  blitGlyph(glyphSet[11 + parseInt(hh[1], 10)], timeX + 34, timeY);
  blitGlyph(glyphSet[11 + parseInt(mm[0], 10)], timeX, timeY + 56);
  blitGlyph(glyphSet[11 + parseInt(mm[1], 10)], timeX + 34, timeY + 56);
  ctx.restore();
}

// Plantilla exacta de 28 glifos 'Xc' (3,257 bytes) extraída de tu btsnoop_hci.log (LY735 / V20400)
const LY735_FONT_GLYPHS_B64 = [
  'WGMMABQAAgAOAP//AAAAAP/g/+D/4ODg4ODg4ODg4ODg4ODg4ODg4ODg4OD/4P/g/+AAAAAAWGMMABQA',
  'AgAOAP//AAAAAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAAAAAAWGMMABQAAgAOAP//',
  'AAAAAP/g/+D/4ADgAOAA4ADg/+D/4P/g4ADgAOAA4AD/4P/g/+AAAAAAWGMMABQAAgAOAP//AAAAAP/g',
  '/+D/4ADgAOAA4ADg/+D/4P/gAOAA4ADgAOD/4P/g/+AAAAAAWGMMABQAAgAOAP//AAAAAODg4ODg4ODg',
  '4ODg4ODg/+D/4P/gAOAA4ADgAOAA4ADgAOAAAAAAWGMMABQAAgAOAP//AAAAAP/g/+D/4OAA4ADgAOAA',
  '/+D/4P/gAOAA4ADgAOD/4P/g/+AAAAAAWGMMABQAAgAOAP//AAAAAP/g/+D/4OAA4ADgAOAA/+D/4P/g',
  '4ODg4ODg4OD/4P/g/+AAAAAAWGMMABQAAgAOAP//AAAAAP/g/+D/4ADgAOAA4ADgAOAA4ADgAOAA4ADg',
  'AOAA4ADgAOAAAAAAWGMMABQAAgAOAP//AAAAAP/g/+D/4ODg4ODg4ODg/+D/4P/g4ODg4ODg4OD/4P/g',
  '/+AAAAAAWGMMABQAAgAOAP//AAAAAP/g/+D/4ODg4ODg4ODg/+D/4P/gAOAA4ADgAOD/4P/g/+AAAAAA',
  'WGMkAAIAAgAOAP//AAD/////8P/////wWGMeADIAAgAOAP//AAD////8/////P////z////8/////P//',
  '//z////8/////P////z////8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/A',
  'D/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/A',
  'D/z/wA/8/8AP/P/AD/z/wA/8/////P////z////8/////P////z////8/////P////z////8/////Fhj',
  'HgAyAAIADgD//wAAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AA',
  'AD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AA',
  'AD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AA',
  'AD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8ABYYx4AMgACAA4A//8AAP////z////8/////P//',
  '//z////8/////P////z////8/////P////wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAA',
  'D/wAAA/8/////P////z////8/////P////z////8/////P////z////8/////P/AAAD/wAAA/8AAAP/A',
  'AAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD////8/////P////z////8/////P////z////8/////P//',
  '//z////8WGMeADIAAgAOAP//AAD////8/////P////z////8/////P////z////8/////P////z////8',
  'AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/P////z////8/////P////z////8',
  '/////P////z////8/////P////wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8',
  '/////P////z////8/////P////z////8/////P////z////8/////FhjHgAyAAIADgD//wAA/8AP/P/A',
  'D/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/A',
  'D/z/wA/8/8AP/P/AD/z////8/////P////z////8/////P////z////8/////P////z////8AAAP/AAA',
  'D/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAA',
  'D/wAAA/8AAAP/AAAD/xYYx4AMgACAA4A//8AAP////z////8/////P////z////8/////P////z////8',
  '/////P////z/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/////P////z////8',
  '/////P////z////8/////P////z////8/////AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8',
  'AAAP/AAAD/z////8/////P////z////8/////P////z////8/////P////z////8WGMeADIAAgAOAP//',
  'AAD////8/////P////z////8/////P////z////8/////P////z////8/8AAAP/AAAD/wAAA/8AAAP/A',
  'AAD/wAAA/8AAAP/AAAD/wAAA/8AAAP////z////8/////P////z////8/////P////z////8/////P//',
  '//z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/////P////z////8/////P//',
  '//z////8/////P////z////8/////FhjHgAyAAIADgD//wAA/////P////z////8/////P////z////8',
  '/////P////z////8/////AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8',
  'AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8',
  'AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8AAAP/AAAD/xYYx4A',
  'MgACAA4A//8AAP////z////8/////P////z////8/////P////z////8/////P////z/wA/8/8AP/P/A',
  'D/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/////P////z////8/////P////z////8/////P//',
  '//z////8/////P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z////8/////P//',
  '//z////8/////P////z////8/////P////z////8WGMeADIAAgAOAP//AAD////8/////P////z////8',
  '/////P////z////8/////P////z////8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8/8AP/P/AD/z/wA/8',
  '/8AP/P////z////8/////P////z////8/////P////z////8/////P////wAAA/8AAAP/AAAD/wAAA/8',
  'AAAP/AAAD/wAAA/8AAAP/AAAD/wAAA/8/////P////z////8/////P////z////8/////P////z////8',
  '/////FhjJAANAAIADgD//wAA4Dn/OHDgOf84cPj5/z5w+PnHPnD4+cc+cOc5xznw5znHOfDnOcc58Oc5',
  'xzhw5znHOHDnOf84cOA5/zhw4Dn/OHBYYyQADQACAA4A//8AAD/nHP+AP+cc/4A/5xz/gAcHHOAABwcc',
  '4AAHBxz/gAcHHP+ABwcc/4AHBxzgAAcHHOAABwf8/4AHB/z/gAcH/P+AWGMkAA0AAgAOAP//AABznP+f',
  'gHOc/5+Ac5z/n4BznOAccHOc4Bxwc5z/nHBznP+ccHOc/5xwDnDgHHAOcOAccA5w/5+ADnD/n4AOcP+f',
  'gFhjJAANAAIADgD//wAAP+cc44A/5xzjgD/nHOOABwcc44AHBxzjgAcH/OOABwf844AHB/zjgAcHHOOA',
  'Bwcc44AHBxz/gAcHHP+ABwcc/4BYYyQADQACAA4A//8AAAf8/5wAB/z/nAAH/P+cAAcA45wABwDjnAAH',
  '/PwcAAf8/BwAB/z8HAAHAOOcAAcA45wABwDjnAAHAOOcAAcA45wAWGMkAA0AAgAOAP//AAAf8/5/wB/z',
  '/n/AH/P+f8AcA44OABwDjg4AH/P+DgAf8/4OAB/z/g4AAHOODgAAc44OAB/zjg4AH/OODgAf844OAFhj',
  'JAANAAIADgD//wAAP+cc4cA/5xzhwD/nHPnAOAcc+cA4Bxz5wD/nHOfAP+cc58A/5xznwADnHOHAAOcc',
  '4cA/5/zhwD/n/OHAP+f84cA='
].join('');

function decodeBase64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexColorToRgb(hex) {
  const clean = String(hex || '#ffffff').replace('#', '').trim();
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return {
    r: Number.isNaN(r) ? 255 : r,
    g: Number.isNaN(g) ? 255 : g,
    b: Number.isNaN(b) ? 255 : b
  };
}

// Arma el payload de 6 bytes del comando de inicio 0x1F / 0x02 según calibración de posición
function buildWatchfaceStartPayload() {
  const posIndexMap = { top: 0, bottom: 1, left: 2, right: 3 };
  const idx = posIndexMap[wfState.clockPos] ?? 0;
  const slotMode = wfPosByteSlot ? wfPosByteSlot.value : 'b1_0to3';
  const { r, g, b } = hexColorToRgb(wfState.digitColor);

  let b0 = 0x01;
  let b1 = 0x00;
  if (slotMode === 'b0_1to4') {
    b0 = idx + 1;
    b1 = 0x00;
  } else if (slotMode === 'b0_0to3') {
    b0 = idx;
    b1 = 0x00;
  } else if (slotMode === 'b1_0to3') {
    b0 = 0x01;
    b1 = idx;
  } else if (slotMode === 'b1_1to4') {
    b0 = 0x01;
    b1 = idx + 1;
  }

  return [b0, b1, r & 0xFF, g & 0xFF, b & 0xFF, 0x00];
}

// Extrae los 28 glifos originales de tu captura LY735 (como base o respaldo)
let cachedOriginalGlyphs = null;
function getOriginal28Glyphs() {
  if (cachedOriginalGlyphs) return cachedOriginalGlyphs;
  const bytes = decodeBase64ToBytes(LY735_FONT_GLYPHS_B64);
  const list = [];
  let off = 0;
  while (off + 14 <= bytes.length && bytes[off] === 0x58 && bytes[off + 1] === 0x63) {
    const w = bytes[off + 2] | (bytes[off + 3] << 8);
    const h = bytes[off + 4] | (bytes[off + 5] << 8);
    const hdrLen = bytes[off + 8] | (bytes[off + 9] << 8);
    const rowBytes = Math.ceil(w / 8);
    const dataLen = rowBytes * h;
    list.push({
      w,
      h,
      bits: bytes.slice(off + hdrLen, off + hdrLen + dataLen)
    });
    off += hdrLen + dataLen;
  }
  cachedOriginalGlyphs = list;
  return list;
}

// Rasteriza cualquier texto en un mapa de bits 1-bit exacto (w x h) compatible con 'Xc'
function rasterizeTextTo1Bit(text, w, h, fontCss, threshold = 115) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const gctx = c.getContext('2d', { willReadFrequently: true });
  gctx.clearRect(0, 0, w, h);
  gctx.fillStyle = '#ffffff';
  gctx.font = fontCss;
  gctx.textAlign = 'center';
  gctx.textBaseline = 'middle';
  // Ajuste vertical fino para centrar ópticamente dígitos y mayúsculas
  gctx.fillText(text, w / 2, h / 2 + 1, w - 1);

  const img = gctx.getImageData(0, 0, w, h).data;
  const rowBytes = Math.ceil(w / 8);
  const bits = new Uint8Array(rowBytes * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const alpha = img[(y * w + x) * 4 + 3];
      if (alpha >= threshold) {
        bits[y * rowBytes + (x >> 3)] |= (0x80 >> (x & 7));
      }
    }
  }
  return { w, h, bits };
}

// Genera los 28 glifos 1-bit según la tipografía y el idioma seleccionados
function generate28GlyphBitmaps() {
  const style = wfState.fontStyle || 'modern';
  const lang = wfState.dayLang || 'es';
  const orig = getOriginal28Glyphs();

  if (style === 'original' && lang === 'en') {
    return orig;
  }

  const fontPresets = {
    modern: {
      small: '700 17px "Segoe UI", system-ui, sans-serif',
      big:   '800 44px "Segoe UI", system-ui, sans-serif',
      day:   '800 12px "Segoe UI", system-ui, sans-serif',
      thresh: 115
    },
    rounded: {
      small: '700 17px "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif',
      big:   '800 43px "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif',
      day:   '800 12px "Trebuchet MS", system-ui, sans-serif',
      thresh: 105
    },
    minimal: {
      small: '300 17px "Segoe UI Light", "Helvetica Neue", system-ui, sans-serif',
      big:   '300 46px "Segoe UI Light", "Helvetica Neue", system-ui, sans-serif',
      day:   '600 11px "Segoe UI", system-ui, sans-serif',
      thresh: 85
    },
    retro: {
      small: '700 16px "Courier New", ui-monospace, monospace',
      big:   '800 42px "Courier New", ui-monospace, monospace',
      day:   '700 12px "Courier New", ui-monospace, monospace',
      thresh: 110
    }
  };

  const preset = fontPresets[style] || fontPresets.modern;
  const daysLabels = lang === 'es'
    ? ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM']
    : ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  const out = [];

  // 1) G00..G09: Dígitos pequeños de fecha (12x20)
  for (let d = 0; d <= 9; d++) {
    out.push(style === 'original'
      ? orig[d]
      : rasterizeTextTo1Bit(String(d), 12, 20, preset.small, preset.thresh));
  }

  // 2) G10: Barra horizontal separadora (36x2)
  out.push(orig[10]);

  // 3) G11..G20: Dígitos grandes de hora (30x50)
  for (let d = 0; d <= 9; d++) {
    out.push(style === 'original'
      ? orig[11 + d]
      : rasterizeTextTo1Bit(String(d), 30, 50, preset.big, preset.thresh));
  }

  // 4) G21..G27: Días de la semana (36x13)
  for (let i = 0; i < 7; i++) {
    out.push(style === 'original' && lang === 'en'
      ? orig[21 + i]
      : rasterizeTextTo1Bit(daysLabels[i], 36, 13, preset.day, preset.thresh));
  }

  return out;
}

// Empaqueta los 28 glifos 'Xc' en exactamente 3,257 bytes con el color elegido
function buildColoredFontGlyphs(hexColor) {
  const glyphs = generate28GlyphBitmaps();
  const { r, g, b } = hexColorToRgb(hexColor);
  const rgb565 = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
  const hi = (rgb565 >> 8) & 0xFF;
  const lo = rgb565 & 0xFF;
  const fontLittleEndian = !wfFontByteOrder || wfFontByteOrder.value === 'le';

  const fg0 = fontLittleEndian ? lo : hi;
  const fg1 = fontLittleEndian ? hi : lo;

  const out = new Uint8Array(3257);
  let off = 0;
  for (let i = 0; i < glyphs.length; i++) {
    const gl = glyphs[i];
    // Cabecera de 14 bytes: 'Xc' + w(LE) + h(LE) + mode(2) + hdrLen(14) + fg(2B) + bg(00 00)
    out[off]     = 0x58; // 'X'
    out[off + 1] = 0x63; // 'c'
    out[off + 2] = gl.w & 0xFF;
    out[off + 3] = (gl.w >> 8) & 0xFF;
    out[off + 4] = gl.h & 0xFF;
    out[off + 5] = (gl.h >> 8) & 0xFF;
    out[off + 6] = 0x02;
    out[off + 7] = 0x00;
    out[off + 8] = 0x0E;
    out[off + 9] = 0x00;
    out[off + 10] = fg0;
    out[off + 11] = fg1;
    out[off + 12] = 0x00;
    out[off + 13] = 0x00;
    out.set(gl.bits, off + 14);
    off += 14 + gl.bits.length;
  }
  return out;
}

// Convierte el fondo limpio (sin hora superpuesta) al binario completo LY735 (Fuentes Xc + Cabecera 10B + RGB565)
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
  const pixelBytes = new Uint8Array(w * h * 2);
  const bigEndian = wfByteOrder.value === 'be';

  for (let i = 0, p = 0; i < imgData.length; i += 4, p += 2) {
    const r = imgData[i];
    const g = imgData[i + 1];
    const b = imgData[i + 2];

    // Empaquetado 16-bit: RRRRRGGG GGGBBBBB (Big-Endian confirmado: rojo = F8 00)
    const rgb565 = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);

    if (bigEndian) {
      pixelBytes[p] = (rgb565 >> 8) & 0xFF;
      pixelBytes[p + 1] = rgb565 & 0xFF;
    } else {
      pixelBytes[p] = rgb565 & 0xFF;
      pixelBytes[p + 1] = (rgb565 >> 8) & 0xFF;
    }
  }

  let out;
  const isLy735 = wfChannelSelect.value === 'ly735';

  if (isLy735) {
    // 1) 3,257 bytes de fuentes Xc coloreadas
    const fontBytes = buildColoredFontGlyphs(wfState.digitColor);
    // 2) Cabecera de imagen de 10 bytes (confirmada: 16 01 [W LE] [H LE] 00 00 0A 00)
    const bgHeader = new Uint8Array([
      0x16, 0x01,
      w & 0xFF, (w >> 8) & 0xFF,
      h & 0xFF, (h >> 8) & 0xFF,
      0x00, 0x00,
      0x0A, 0x00
    ]);
    out = new Uint8Array(fontBytes.length + bgHeader.length + pixelBytes.length);
    out.set(fontBytes, 0);
    out.set(bgHeader, fontBytes.length);
    out.set(pixelBytes, fontBytes.length + bgHeader.length);
  } else {
    out = pixelBytes;
  }

  wfState.packedBytes = out;
  btnWfDownloadBin.disabled = false;

  // Suma total de 32 bits verificada por el reloj en el comando de cierre 0x1F/0x03
  let totalSum = 0;
  for (let i = 0; i < out.length; i++) totalSum = (totalSum + out[i]) >>> 0;

  const blockSize = isLy735 ? 200 : (parseInt(wfChunkSize.value, 10) || 180);
  const totalBlocks = Math.ceil(out.length / blockSize);
  const startPayload = buildWatchfaceStartPayload();
  const fontOrderLabel = wfFontByteOrder && wfFontByteOrder.value === 'be' ? 'Big-Endian' : 'Little-Endian';
  const fontFgHex = isLy735 ? bytesToHex(out.slice(10, 12)) : '--';

  wfSizeLabel.textContent = `${(out.length / 1024).toFixed(1)} KB (${isLy735 ? 'LY735' : 'RGB565'})`;

  wfHexPreview.textContent = [
    `Binario ${isLy735 ? 'LY735 completo' : 'RGB565 crudo'}: ${out.length.toLocaleString('es-CO')} bytes (${totalBlocks} bloques de ${blockSize}B)`,
    `Fondo: ${w}×${h} ${bigEndian ? 'Big-Endian' : 'Little-Endian'} | Dígitos Xc: ${fontOrderLabel} (fg=${fontFgHex})`,
    `Inicio 0x1F/0x02 -> [${bytesToHex(startPayload)}] (${wfState.digitColor.toUpperCase()})`,
    `Cierre 0x1F/0x03 -> Largo: 0x${out.length.toString(16).toUpperCase().padStart(8, '0')} | Checksum: 0x${totalSum.toString(16).toUpperCase().padStart(8, '0')}`,
    `Primeros 12B píxeles: ${bytesToHex(pixelBytes.slice(0, 12))}`
  ].join('\n');

  wfUploadStatus.textContent = isLy735 ? 'Paquete LY735 listo (727 bloques)' : 'Binario RGB565 listo';
  wfUploadPct.textContent = '0%';
  wfProgressFill.style.width = '0%';
  wfUploadMeta.textContent = `Bloques: 0 / ${totalBlocks} · Velocidad: -- KB/s · ACK reloj (0x20): ${bleState.wfAckCount}`;

  return out;
}

function waitForWatchfaceAck(timeoutMs = 3500) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      bleState.wfAckResolver = null;
      resolve(null);
    }, timeoutMs);
    bleState.wfAckResolver = statusCode => {
      clearTimeout(timer);
      resolve(statusCode);
    };
  });
}

// Notificaciones del canal auxiliar 0xFF11 (solo para modo crudo 0xFFFF)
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

// Envía una trama FitPro en rebanadas de 20 bytes usando la cola serializada segura
async function writeUartSlices(frame, sliceDelayMs) {
  for (let i = 0; i < frame.length; i += 20) {
    const slice = frame.slice(i, i + 20);
    await bleWriteSliceSafe(slice);
    if (sliceDelayMs > 0 && i + 20 < frame.length) {
      await sleep(sliceDelayMs);
    }
  }
}

// Transferencia oficial del protocolo LY735 (0x1F/0x02 -> 727 bloques 0x1F/0x01 -> 0x1F/0x03)
async function runWatchfaceTransfer(simulateOnly = false) {
  if (wfState.uploading) return;

  const bytes = packCanvasToRGB565();
  const isLy735 = wfChannelSelect.value === 'ly735';
  const blockSize = isLy735 ? 200 : (parseInt(wfChunkSize.value, 10) || 180);
  const parsedDelay = parseInt(wfDelayMs.value, 10);
  let sliceDelayMs = Number.isNaN(parsedDelay) ? 0 : Math.max(0, parsedDelay);
  const totalBlocks = Math.ceil(bytes.length / blockSize);

  if (!simulateOnly && !isConnected()) {
    showToast('Conecta tu reloj primero');
    return;
  }

  if (!simulateOnly && !isLy735 && !bleState.fastWriteChar) {
    showToast('Canal 0xFFFF no disponible; usa el protocolo LY735 (UART)');
    return;
  }

  wfState.uploading = true;
  wfState.cancelRequested = false;
  bleState.wfAckCount = 0;
  btnWfUploadBle.disabled = true;
  btnWfSimulate.disabled = true;
  btnWfCancelUpload.style.display = 'block';

  const startTime = performance.now();
  let bytesSent = 0;
  let uploadWakeLock = null;

  // Mantiene la pantalla/pestaña activa para que Chrome no estrangule los temporizadores
  if (!simulateOnly && 'wakeLock' in navigator) {
    try {
      uploadWakeLock = await navigator.wakeLock.request('screen');
    } catch {
      // Continúa normalmente si el navegador no concede Wake Lock
    }
  }

  try {
    if (isLy735) {
      // ================================================================
      // PROTOCOLO EXACTO LY735 (Extraído de tu btsnoop_hci.log)
      // ================================================================
      // PASO 1: Comando de inicio 0x1F / 0x02 -> [b0, b1, R, G, B, 0x00]
      wfUploadStatus.textContent = simulateOnly
        ? 'Simulando handshake 0x1F/0x02...'
        : 'Iniciando transferencia en el reloj...';

      const startFrame = wfHeaderHex.value.trim()
        ? hexToBytes(wfHeaderHex.value.trim())
        : buildFitProPacket(0x1F, 0x02, buildWatchfaceStartPayload());

      if (!simulateOnly) {
        // Espera a que termine cualquier comando pendiente y limpia el buffer de entrada
        await bleState.writeQueue;
        await bleState.lowLevelWriteChain;
        bleState.rxBuffer = [];

        addLog(`WATCHFACE INICIO → ${bytesToHex(startFrame)}`);
        const readyPromise = waitForWatchfaceAck(6000);
        await writeUartSlices(startFrame, sliceDelayMs);
        const readyRes = await readyPromise;
        if (!readyRes) {
          throw new Error('El reloj no respondió al inicio (0x20/0x01 = 1000). Reintenta reconectando.');
        }
        // Envía y ESPERA el ACK 0xDC antes de mandar el bloque #1 (sin pausa muerta extra)
        await sendHostAck(0x20, readyRes.pktLen);
        addLog(`Reloj listo para recibir bloques (código ${readyRes.statusCode}, pausa=${sliceDelayMs}ms).`);
        wfUploadMeta.textContent = `Bloques: 0 / ${totalBlocks} · Handshake OK (${readyRes.statusCode}) · ACK reloj (0x20): ${bleState.wfAckCount}`;
      } else {
        await sleep(150);
      }

      // PASO 2: Enviar bloques secuenciales (1..727) de 200B + checksum 16-bit
      wfUploadStatus.textContent = simulateOnly
        ? 'Simulando 727 bloques LY735...'
        : 'Subiendo esfera al reloj (no desconectes)...';

      for (let seq = 1; seq <= totalBlocks; seq++) {
        if (wfState.cancelRequested) {
          wfUploadStatus.textContent = 'Transferencia cancelada';
          addLog('Subida de esfera cancelada por el usuario.');
          showToast('Subida cancelada');
          return;
        }

        const offset = (seq - 1) * blockSize;
        const chunk = bytes.slice(offset, offset + blockSize);
        const seqHi = (seq >> 8) & 0xFF;
        const seqLo = seq & 0xFF;

        // Checksum exacto verificado 727/727: (seqHi + seqLo + sum(chunk)) & 0xFFFF
        let csum = seqHi + seqLo;
        for (let k = 0; k < chunk.length; k++) csum += chunk[k];
        csum &= 0xFFFF;

        const payload = new Uint8Array(2 + chunk.length + 2);
        payload[0] = seqHi;
        payload[1] = seqLo;
        payload.set(chunk, 2);
        payload[payload.length - 2] = (csum >> 8) & 0xFF;
        payload[payload.length - 1] = csum & 0xFF;

        const blockFrame = buildFitProPacket(0x1F, 0x01, payload);

        if (!simulateOnly) {
          let ackRes = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            const ackPromise = waitForWatchfaceAck(3500);
            await writeUartSlices(blockFrame, sliceDelayMs);
            ackRes = await ackPromise;
            if (ackRes !== null) {
              // Envía ACK 0xDC serializado e inicia inmediatamente el siguiente bloque
              await sendHostAck(0x20, ackRes.pktLen);
              break;
            }
            // Freno adaptativo: si el adaptador se saturó en 0ms, sube +3ms automáticamente
            sliceDelayMs = Math.min(25, sliceDelayMs + 3);
            wfDelayMs.value = String(sliceDelayMs);
            addLog(`Sin ACK en bloque #${seq} (intento ${attempt}/3) · Auto-ajuste pausa a ${sliceDelayMs}ms`);
            await sleep(120);
          }
          if (ackRes === null) {
            throw new Error(`El reloj dejó de confirmar en el bloque #${seq} / ${totalBlocks} (ACKs recibidos: ${bleState.wfAckCount}).`);
          }
        } else {
          await sleep(3);
        }

        bytesSent += chunk.length;

        if (seq === 1 || seq % 2 === 0 || seq === totalBlocks) {
          const pct = Math.min(100, Math.round((bytesSent / bytes.length) * 100));
          const elapsedSec = Math.max(0.1, (performance.now() - startTime) / 1000);
          const speedBytesSec = bytesSent / elapsedSec;
          const speedKBs = (speedBytesSec / 1024).toFixed(2);
          const etaSec = Math.max(0, Math.round((bytes.length - bytesSent) / Math.max(1, speedBytesSec)));

          wfUploadPct.textContent = `${pct}%`;
          wfProgressFill.style.width = `${pct}%`;
          wfUploadMeta.textContent = `Bloques: ${seq}/${totalBlocks} · ${speedKBs} KB/s · Restan ~${etaSec}s · Pausa: ${sliceDelayMs}ms`;
        }
      }

      // PASO 3: Comando de cierre y verificación global 0x1F / 0x03 -> [totalLen:4B, totalSum:4B]
      let totalSum = 0;
      for (let i = 0; i < bytes.length; i++) totalSum = (totalSum + bytes[i]) >>> 0;

      const totalLen = bytes.length >>> 0;
      const endFrame = wfFooterHex.value.trim()
        ? hexToBytes(wfFooterHex.value.trim())
        : buildFitProPacket(0x1F, 0x03, [
            (totalLen >>> 24) & 0xFF,
            (totalLen >>> 16) & 0xFF,
            (totalLen >>> 8) & 0xFF,
            totalLen & 0xFF,
            (totalSum >>> 24) & 0xFF,
            (totalSum >>> 16) & 0xFF,
            (totalSum >>> 8) & 0xFF,
            totalSum & 0xFF
          ]);

      wfUploadStatus.textContent = simulateOnly
        ? 'Simulando verificación final 0x1F/0x03...'
        : 'Verificando checksum en el reloj...';

      if (!simulateOnly) {
        addLog(`WATCHFACE FIN → ${bytesToHex(endFrame)}`);
        const finalPromise = waitForWatchfaceAck(8000);
        await writeUartSlices(endFrame, sliceDelayMs);
        const finalRes = await finalPromise;
        if (finalRes) {
          await sendHostAck(0x20, finalRes.pktLen);
          addLog(`Respuesta final del reloj (0x20/0x01): código ${finalRes.statusCode} (2 = Aplicada con éxito).`);
        } else {
          addLog('Nota: El reloj no devolvió código final 0x20/0x01 tras el cierre (verifica si la esfera se aplicó).');
        }
      } else {
        await sleep(150);
      }

      wfUploadStatus.textContent = simulateOnly
        ? 'Simulación LY735 completada (100%)'
        : '¡Esfera instalada en tu reloj (100%)!';
      showToast(simulateOnly ? 'Simulación LY735 completada' : '¡Esfera instalada en tu T900 Ultra 2!');
    } else {
      // Modo auxiliar crudo por 0xFFFF (respaldo experimental)
      wfUploadStatus.textContent = simulateOnly ? 'Simulando envío crudo...' : 'Enviando por 0xFF22...';
      for (let pktIdx = 0; pktIdx < totalBlocks; pktIdx++) {
        if (wfState.cancelRequested) return;
        const start = pktIdx * blockSize;
        const chunk = bytes.slice(start, start + blockSize);
        if (!simulateOnly) {
          await bleState.fastWriteChar.writeValueWithoutResponse(chunk);
        }
        bytesSent += chunk.length;
        if (!simulateOnly && wfWaitAck.checked && bytesSent % 4096 < blockSize && pktIdx > 0) {
          await waitForFastAck(800);
        }
        if (pktIdx % 3 === 0 || pktIdx === totalBlocks - 1) {
          const pct = Math.min(100, Math.round((bytesSent / bytes.length) * 100));
          const elapsedSec = Math.max(0.1, (performance.now() - startTime) / 1000);
          const speedKBs = (bytesSent / 1024 / elapsedSec).toFixed(1);
          wfUploadPct.textContent = `${pct}%`;
          wfProgressFill.style.width = `${pct}%`;
          wfUploadMeta.textContent = `Bloques: ${pktIdx + 1} / ${totalBlocks} · Velocidad: ${speedKBs} KB/s · 0xFF11: ${bleState.fastRxCount}`;
        }
        await sleep(simulateOnly ? 4 : sliceDelayMs);
      }
      wfUploadStatus.textContent = 'Transferencia 0xFFFF completada (100%)';
    }
  } catch (err) {
    wfUploadStatus.textContent = `Error: ${err.message}`;
    addLog(`Error subiendo esfera: ${err.message}`);
    const lastLines = logBox.textContent.trim().split('\n').slice(-5).join('\n');
    wfHexPreview.textContent = `ERROR BLE: ${err.message}\n\nÚltimos eventos de la consola:\n${lastLines}`;
    showToast('Error durante la subida (detalle visible abajo)');
  } finally {
    if (uploadWakeLock) {
      uploadWakeLock.release().catch(() => {});
      uploadWakeLock = null;
    }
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

wfFontStyle.addEventListener('change', () => {
  wfState.fontStyle = wfFontStyle.value;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
});

wfDayLang.addEventListener('change', () => {
  wfState.dayLang = wfDayLang.value;
  renderWatchfaceCanvas(wfCtx, wfState.showPreviewClock);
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
updateWatchfaceResolution();
setInterval(() => {
  if (wfState.showPreviewClock && !wfState.uploading) {
    renderWatchfaceCanvas(wfCtx, true);
  }
}, 30000);
