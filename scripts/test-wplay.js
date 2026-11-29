'use strict';
/**
 * Prueba de conexión y extracción de cuotas de Wplay.
 * Uso: node scripts/test-wplay.js
 *
 * Requiere que WPLAY_EMAIL y WPLAY_PASSWORD estén configurados en .env
 * Este script intenta hacer login y extraer cuotas de los eventos configurados.
 */
const config = require('../backend/config');
const { WplayProvider } = require('../backend/providers/wplay/client');

(async () => {
  console.log('╔═══════════════════════════════════════════╗');
  console.log('║   WPLAY - Prueba de conexión y cuotas    ║');
  console.log('╚═══════════════════════════════════════════╝');
  console.log();

  if (!config.wplay.enabled) {
    console.log('⚠️  WPLAY_ENABLED no está en "1" en .env');
    console.log('   Agrega: WPLAY_ENABLED=1');
    process.exit(0);
  }

  if (!config.wplay.email || !config.wplay.password) {
    console.log('❌ Faltan credenciales de Wplay en .env');
    console.log('   Configura: WPLAY_EMAIL y WPLAY_PASSWORD');
    console.log('   (Este archivo .env NO se sube a GitHub)');
    process.exit(1);
  }

  console.log(`📧 Email: ${config.wplay.email}`);
  console.log(`🔑 Password: ${'*'.repeat(config.wplay.password.length)}`);
  console.log(`🎯 Eventos: ${config.wplay.liveEventIds.join(', ')}`);
  console.log();

  const provider = new WplayProvider();

  try {
    console.log('🔐 Intentando login en Wplay...');
    await provider.ensureLogin();
    console.log('✅ Login exitoso');
    console.log();

    for (const eventId of config.wplay.liveEventIds) {
      console.log(`📊 Extrayendo cuotas del evento ${eventId}...`);
      const match = await provider.getMatch(`wplay:event:${eventId}`);
      if (match && match.odds && match.odds.length > 0) {
        console.log(`   ✅ ${match.odds.length} cuota(s) encontrada(s):`);
        for (const odd of match.odds) {
          console.log(`      ${odd.market} | ${odd.selection} | ${odd.decimalOdds} | ${odd.source}`);
        }
      } else {
        console.log(`   ⚠️  No se encontraron cuotas para el evento ${eventId}`);
      }
      console.log();
    }

    console.log(`📈 Total de peticiones realizadas: ${provider.requestCount}`);
    console.log();
    console.log('✅ Prueba completada exitosamente');
  } catch (err) {
    console.error(`❌ Error: ${err.message}`);
    console.log();
    console.log('💡 Posibles soluciones:');
    console.log('   1. Verifica que WPLAY_EMAIL y WPLAY_PASSWORD sean correctos');
    console.log('   2. Wplay puede tener protección anti-bot (Cloudflare, etc.)');
    console.log('   3. Si el login falla, usa el login manual en el navegador');
    console.log('   4. Verifica que el ID del evento sea correcto');
    process.exit(1);
  }
})();
