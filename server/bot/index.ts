import { Bot, type Context } from 'node-telegram-bot-api';
import dotenv from 'dotenv';
import localtunnel from 'localtunnel';
import { handleInlineQuery } from './inlineMode';

dotenv.config();

// Get bot token from environment variables
const token = process.env.TELEGRAM_TOKEN;
if (!token) {
  console.error('TELEGRAM_TOKEN is not defined in environment variables');
  process.exit(1);
}

// Get default admin ID
const defaultAdminId = process.env.TELEGRAM_DEFAULT_ADMIN ? 
  Number(process.env.TELEGRAM_DEFAULT_ADMIN) : 
  null;

if (!defaultAdminId) {
  console.warn('TELEGRAM_DEFAULT_ADMIN is not defined in environment variables');
}

const bot = new Bot(token);
export const pollingEnabled = process.env.ZAVTRATIPS_BOT_ACTIVE === '1';

// Store for administrators
const admins = new Set<number>();
if (defaultAdminId) {
  admins.add(defaultAdminId);
}

// Function to check if user is admin
const isAdmin = (userId: number): boolean => {
  return admins.has(userId);
};

// Setup localtunnel for HTTPS exposure
let tunnelUrl: string | null = null;

const setupTunnel = async (port: number) => {
  try {
    const subdomain = process.env.LOCALTUNNEL_SUBDOMAIN;
    
    const options = subdomain ? { subdomain } : {};
    const tunnel = await localtunnel({ port, ...options });
    
    tunnelUrl = tunnel.url;
    console.log(`🚀 Bot webhook is available at: ${tunnelUrl}`);
    
    tunnel.on('close', () => {
      console.log('Tunnel closed');
      tunnelUrl = null;
    });
    
    return tunnel;
  } catch (error) {
    console.error('Failed to create tunnel:', error);
    return null;
  }
};

// Setup webhook when tunnel is ready
const setupWebhook = async () => {
  if (!tunnelUrl) {
    console.warn('Cannot set webhook: tunnel URL is not available');
    return;
  }
  
  try {
    const webhookUrl = `${tunnelUrl}/bot${token}`;
    await bot.api.setWebhook({ url: webhookUrl });
    console.log('Telegram webhook configured');
  } catch (error) {
    console.error('Failed to set webhook:', error);
  }
};

const openAppText = 'Open ZavtraTips';

const getWebAppUrl = () => {
  try {
    const url = new URL('/app', process.env.PUBLIC_URL || tunnelUrl || '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
};

const setWebAppMenu = (url: string, chatId?: number) => bot.api.setChatMenuButton({
  chat_id: chatId,
  menu_button: { type: 'web_app', text: openAppText, web_app: { url } }
});

export const setupMiniAppButton = async () => {
  const url = getWebAppUrl();
  if (!url) {
    console.warn('Telegram menu button requires an HTTPS Web App URL');
    return;
  }

  const updates = [setWebAppMenu(url)];
  if (defaultAdminId) updates.push(setWebAppMenu(url, defaultAdminId));
  const results = await Promise.allSettled(updates);
  if (results.every(result => result.status === 'fulfilled' && result.value)) {
    console.log('Telegram Mini App menu configured');
  } else {
    console.error('Could not configure all Telegram Mini App menu buttons');
  }
};

const replyWithMiniAppButton = (ctx: Context, text: string) => {
  const url = getWebAppUrl();
  if (!url) return ctx.reply('The ZavtraTips Web App URL is unavailable.');

  return ctx.reply(text, {
    reply_markup: {
      inline_keyboard: [[{ text: openAppText, web_app: { url } }]]
    }
  });
};

// Initialize the bot with tunnel
export const initBot = async (port: number) => {
  const tunnel = await setupTunnel(port);
  if (tunnel) {
    if (!pollingEnabled) await setupWebhook();
    if (!pollingEnabled) await setupMiniAppButton();
  }
  
  return {
    tunnel,
    bot
  };
};

// Telegram bot commands
bot.hears(/^\/start(?:@\w+)?(?:\s|$)/, async (ctx) => {
  const msg = ctx.message;
  if (!msg) return;
  const userId = msg.from?.id;
  
  if (!userId) {
    return;
  }
  
  if (msg.chat.type === 'private' && isAdmin(userId)) {
    await replyWithMiniAppButton(ctx, 'Welcome! Tap the button to open the ZavtraTips Web App.');
    return;
  }

  await ctx.reply('Welcome to ZavtraTips Bot! Use /help to see available commands.');
});

// Help command
bot.hears(/\/help/, async (ctx) => {
  const msg = ctx.message;
  if (!msg) return;
  const userId = msg.from?.id;
  
  if (!userId) {
    return;
  }
  
  let helpText = 'Available commands:\n' +
    '/start - Start the bot\n' +
    '/help - Show this help message';
    
  if (isAdmin(userId)) {
    helpText += '\n/app - Open the ZavtraTips Web App in this bot’s private chat';
    helpText += '\n/forcebutton - Restore the Web App menu button in your chat';
  }
  
  await ctx.reply(helpText);
});

// Add app command for immediate WebApp access
bot.hears(/^\/app(?:@\w+)?(?:\s|$)/, async (ctx) => {
  const userId = ctx.message?.from?.id;
  if (!userId || !isAdmin(userId)) {
    await ctx.reply('Sorry, this command is only available for administrators.');
    return;
  }

  if (ctx.chat?.type !== 'private') {
    await ctx.reply('Open the bot’s private chat and send /app.');
    return;
  }

  await replyWithMiniAppButton(ctx, 'Tap the button to open the ZavtraTips Web App.');
});

// Force reset the bot button (admin only)
bot.hears(/^\/forcebutton(?:@\w+)?(?:\s|$)/, async (ctx) => {
  const userId = ctx.message?.from?.id;
  if (!userId || !isAdmin(userId)) {
    await ctx.reply('Sorry, this command is only available for administrators.');
    return;
  }

  if (ctx.chat?.type !== 'private') {
    await ctx.reply('Open the bot’s private chat and send /forcebutton.');
    return;
  }

  const url = getWebAppUrl();
  const updated = url && await setWebAppMenu(url, ctx.chat.id).catch(() => false);
  await replyWithMiniAppButton(ctx, updated
    ? 'The menu button was restored. You can also use this button.'
    : 'Telegram could not restore the menu button. Use this button to open the Web App.');
});

// Add inline query handler for recommendations search
bot.on('inline_query', async (ctx) => {
  if (ctx.inlineQuery) await handleInlineQuery(bot, ctx.inlineQuery);
});

export default bot;
