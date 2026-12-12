export async function startBot(token, appUrl, { isRegistered, register }) {
  async function call(method, body) {
    const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000)
    });
    const data = await response.json();
    if (!data.ok) {
      const error = new Error(method + ' HTTP ' + response.status);
      error.retryAfter = data.parameters?.retry_after;
      error.permanent = method === 'sendMessage' && [400, 403].includes(response.status);
      throw error;
    }
    return data.result;
  }

  if (appUrl) {
    try {
      await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'NewBron', web_app: { url: appUrl } } });
      console.log('Telegram menyusi sozlandi.');
    } catch {
      console.error('Telegram menyusini sozlab bo‘lmadi. BotFather orqali URL kiriting.');
    }
  }

  const contactKeyboard = {
    keyboard: [[{ text: 'Telefon raqamni yuborish', request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true
  };
  const appKeyboard = appUrl
    ? { inline_keyboard: [[{ text: 'NewBron’ni ochish', web_app: { url: appUrl } }]] }
    : undefined;

  async function handleMessage(message) {
    if (message?.chat.type !== 'private' || !message.from) return;
    const chat_id = message.chat.id;
    const userId = String(message.from.id);
    const reply = (text, reply_markup) => call('sendMessage', { chat_id, text, reply_markup });
    if (message.contact) {
      const { user_id, phone_number } = message.contact;
      if (user_id !== message.from.id || !/^\+?\d{5,15}$/.test(phone_number || '')) {
        await reply('Ro‘yxatdan o‘tish uchun tugma orqali o‘zingizning Telegram raqamingizni yuboring.', contactKeyboard);
        return;
      }
      register(userId, phone_number.startsWith('+') ? phone_number : '+' + phone_number);
      await reply('Ro‘yxatdan o‘tdingiz.', { remove_keyboard: true });
      if (appKeyboard) await reply('Bo‘sh vaqtlarni ko‘rish uchun NewBron’ni oching.', appKeyboard);
      return;
    }

    const text = message.text || '';
    if (/^\/id(?:@\w+)?(?:\s|$)/.test(text)) {
      await reply('Telegram ID: ' + userId);
    } else if (/^\/start(?:@\w+)?(?:\s|$)/.test(text)) {
      if (!isRegistered(userId)) {
        await reply('NewBron’ga xush kelibsiz! Ro‘yxatdan o‘tish uchun Telegram’dagi telefon raqamingizni ulashing.', contactKeyboard);
      } else {
        await reply(appUrl
          ? 'NewBron’ga xush kelibsiz! Bo‘sh vaqtlarni ko‘rish uchun ilovani oching.'
          : 'Ro‘yxatdan o‘tgansiz. Ilova manzili sozlangach, ochish tugmasi chiqadi.', appKeyboard);
      }
    }
  }

  let offset = 0;
  while (true) {
    try {
      const updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      for (const update of updates) {
        try {
          await handleMessage(update.message);
        } catch (error) {
          if (!error.permanent) throw error;
        }
        offset = update.update_id + 1;
      }
    } catch (error) {
      console.error('Telegram bot bilan aloqa uzildi. Qayta urinilmoqda.');
      await new Promise(resolve => setTimeout(resolve, Math.max(3, error.retryAfter || 0) * 1000));
    }
  }
}
