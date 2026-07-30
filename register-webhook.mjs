import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ShopierApiClient } from '@nopeion/shopier';

function loadEnvFile() {
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const i = trimmed.indexOf('=');
    if (i === -1) continue;
    const key = trimmed.slice(0, i).trim();
    const value = trimmed.slice(i + 1).trim();
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile();

const ngrokUrl = process.argv[2];
if (!ngrokUrl) {
  console.error('Kullanim: node register-webhook.mjs https://xxxx.ngrok-free.app');
  process.exit(1);
}

const webhookUrl = `${ngrokUrl.replace(/\/+$/, '')}/webhook`;
const client = new ShopierApiClient({});

console.log('Mevcut kayitli webhooklar:');
console.log(JSON.stringify(await client.webhooks.list(), null, 2));

console.log(`\n${webhookUrl} adresine order.created webhooku kaydediliyor...`);
const created = await client.webhooks.create({ event: 'order.created', url: webhookUrl });
console.log('Kaydedildi:', JSON.stringify(created, null, 2));
