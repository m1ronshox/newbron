# NewBron

NewBron — Telegram Mini App. Bron bekor qilinganda vaqt mijozlar ro‘yxatiga qaytadi. Birinchi tasdiqlagan mijoz bronni oladi. Boshqaruv bo‘limi qayta band qilingan vaqtlar soni va ularning umumiy qiymatini ko‘rsatadi.

## Mahalliy demo

Node.js 24 yoki yangiroq versiyada `npm start` buyrug‘ini ishga tushiring va http://localhost:3000 manzilini oching. **Boshqaruv** bo‘limidagi band vaqtni bekor qiling. U **Bo‘sh vaqtlar** bo‘limida paydo bo‘ladi. Namuna ma’lumotlari mahalliy demo bazasida saqlanadi.

## Telegram botga ulash

1. Telegram’da [@BotFather](https://t.me/BotFather) bilan suhbatni oching va `/newbot` yuboring. Bot nomini **NewBron** deb kiriting va `bot` bilan tugaydigan bo‘sh username tanlang (masalan, `NewBronUzBot`).
2. Ilovani doimiy diskka ega Node.js serverida HTTPS orqali ishga tushiring. `.env.example` asosida muhit o‘zgaruvchilarini sozlang. `BOT_TOKEN` qiymatini server siriga yozing. `ADMIN_TELEGRAM_IDS` qiymatiga xizmat adminlariga ruxsat beradigan bosh adminlarning Telegram ID’larini vergul bilan ajratib kiriting. `APP_URL` uchun ilovaning HTTPS manzilini kiriting. `DB_PATH` uchun doimiy diskdagi faylni tanlang. Demo yozuvlari o‘tmasligi uchun yangi baza faylidan foydalaning.
3. `npm start` ishga tushganda botning **NewBron** menyu tugmasi sozlanadi. Tugmani BotFather orqali ham sozlash mumkin: `/setmenubutton` → bot → HTTPS manzil → **NewBron**.
4. Bot chatida `/start` yuboring va telefon raqamingizni ulashing. Bot chatidagi **NewBron** tugmasidan ilovani oching. Bosh admin xizmat adminining Telegram ID’sini kiritib ruxsat beradi. Xizmat admini o‘z ID’sini botdagi `/id` buyrug‘i orqali oladi va **Boshqaruv** bo‘limida xizmat vaqtlarini va mavjud bronlarni kiritadi. Mijozlar ro‘yxati ilova ochiq turganda har 5 soniyada yangilanadi.

[Telegram Mini Apps hujjatlari](https://core.telegram.org/bots/webapps)
