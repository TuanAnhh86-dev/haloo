export const QUICK_REACTION_DEFAULTS = ["🥰", "😂", "❤️", "👍", "🙏", "🎉"] as const;
export const MAX_QUICK_REACTIONS = 8;

export type EmojiCategoryId =
  | "Smileys"
  | "People"
  | "Animals"
  | "Food"
  | "Activities"
  | "Travel"
  | "Objects"
  | "Symbols"
  | "Flags";

export const EMOJI_CATEGORIES: EmojiCategoryId[] = [
  "Smileys", "People", "Animals", "Food", "Activities", "Travel", "Objects", "Symbols", "Flags",
];

export type EmojiCatalogEntry = {
  emoji: string;
  name: string;
  keywords: string[];
  category: EmojiCategoryId;
};

const rows: Record<EmojiCategoryId, Array<[string, string, string]>> = {
  Smileys: [
    ["😀", "Grinning face", "cười vui mặt cười"], ["😃", "Smiling face with big eyes", "cười vui"],
    ["😄", "Smiling face with smiling eyes", "cười vui"], ["😁", "Beaming face", "cười vui"],
    ["😆", "Grinning squinting face", "cười cười lớn"], ["😅", "Grinning face with sweat", "cười mồ hôi"],
    ["🤣", "Rolling on the floor laughing", "cười lăn hài"], ["😂", "Face with tears of joy", "cười khóc hài"],
    ["🙂", "Slightly smiling face", "cười nhẹ"], ["🙃", "Upside-down face", "ngược"],
    ["😉", "Winking face", "nháy mắt"], ["😊", "Smiling face with smiling eyes", "cười vui"],
    ["😇", "Smiling face with halo", "thiên thần"], ["🥰", "Smiling face with hearts", "yêu thương"],
    ["😍", "Heart eyes", "yêu thích"], ["😘", "Face blowing a kiss", "hôn"],
    ["😋", "Face savoring food", "ngon"], ["😛", "Face with tongue", "lêu lêu"],
    ["😜", "Winking face with tongue", "nháy mắt"], ["🤪", "Zany face", "điên"],
    ["😎", "Smiling face with sunglasses", "ngầu kính"], ["🤓", "Nerd face", "mọt sách"],
    ["🥳", "Partying face", "tiệc vui"], ["😏", "Smirking face", "cười đểu"],
    ["😒", "Unamused face", "khó chịu"], ["😞", "Disappointed face", "thất vọng buồn"],
    ["😢", "Crying face", "khóc buồn"], ["😭", "Loudly crying face", "khóc nhiều"],
    ["🥹", "Face holding back tears", "xúc động"], ["😡", "Enraged face", "giận tức"],
    ["🤔", "Thinking face", "suy nghĩ"], ["🤗", "Hugging face", "ôm"],
    ["🤫", "Shushing face", "im lặng"], ["🤯", "Exploding head", "bất ngờ sốc"],
    ["🥶", "Cold face", "lạnh"], ["🥵", "Hot face", "nóng"],
  ],
  People: [
    ["👋", "Waving hand", "vẫy tay chào"], ["🤚", "Raised back of hand", "bàn tay"],
    ["✋", "Raised hand", "dừng tay"], ["🖐️", "Hand with fingers splayed", "bàn tay"],
    ["👌", "OK hand", "ok đồng ý"], ["🤌", "Pinched fingers", "tay"],
    ["✌️", "Victory hand", "chiến thắng"], ["🤞", "Crossed fingers", "may mắn"],
    ["🤟", "Love-you gesture", "yêu"], ["🤘", "Sign of the horns", "rock"],
    ["🤙", "Call me hand", "gọi điện"], ["👈", "Backhand index pointing left", "trái"],
    ["👉", "Backhand index pointing right", "phải"], ["👆", "Backhand index pointing up", "lên"],
    ["👇", "Backhand index pointing down", "xuống"], ["☝️", "Index pointing up", "chỉ lên"],
    ["👍", "Thumbs up", "thích đồng ý tốt"], ["👎", "Thumbs down", "không thích"],
    ["✊", "Raised fist", "nắm tay"], ["👊", "Oncoming fist", "đấm"],
    ["👏", "Clapping hands", "vỗ tay"], ["🙌", "Raising hands", "ăn mừng"],
    ["👐", "Open hands", "bàn tay"], ["🤲", "Palms up together", "cầu nguyện"],
    ["🙏", "Folded hands", "cảm ơn cầu nguyện"], ["💪", "Flexed biceps", "mạnh cơ bắp"],
    ["🫶", "Heart hands", "trái tim yêu"], ["💅", "Nail polish", "làm đẹp"],
  ],
  Animals: [
    ["🐶", "Dog face", "chó thú cưng"], ["🐱", "Cat face", "mèo thú cưng"],
    ["🐭", "Mouse face", "chuột"], ["🐹", "Hamster", "chuột hamster"],
    ["🐰", "Rabbit face", "thỏ"], ["🦊", "Fox", "cáo"], ["🐻", "Bear", "gấu"],
    ["🐼", "Panda", "gấu trúc"], ["🐨", "Koala", "gấu túi"], ["🐯", "Tiger face", "hổ"],
    ["🦁", "Lion", "sư tử"], ["🐮", "Cow face", "bò"], ["🐸", "Frog", "ếch"],
    ["🐵", "Monkey face", "khỉ"], ["🙈", "See-no-evil monkey", "khỉ"],
    ["🐔", "Chicken", "gà"], ["🐧", "Penguin", "chim cánh cụt"], ["🐦", "Bird", "chim"],
    ["🦄", "Unicorn", "kỳ lân"], ["🐝", "Honeybee", "ong"], ["🦋", "Butterfly", "bướm"],
    ["🐢", "Turtle", "rùa"], ["🐬", "Dolphin", "cá heo"], ["🐳", "Spouting whale", "cá voi"],
    ["🦖", "T-Rex", "khủng long"], ["🐙", "Octopus", "bạch tuộc"], ["🦀", "Crab", "cua"],
  ],
  Food: [
    ["🍏", "Green apple", "táo trái cây"], ["🍎", "Red apple", "táo trái cây"],
    ["🍐", "Pear", "lê trái cây"], ["🍊", "Tangerine", "cam trái cây"],
    ["🍋", "Lemon", "chanh trái cây"], ["🍌", "Banana", "chuối trái cây"],
    ["🍉", "Watermelon", "dưa hấu"], ["🍇", "Grapes", "nho trái cây"],
    ["🍓", "Strawberry", "dâu trái cây"], ["🫐", "Blueberries", "việt quất"],
    ["🍒", "Cherries", "cherry"], ["🥑", "Avocado", "bơ"], ["🍕", "Pizza", "đồ ăn"],
    ["🍔", "Hamburger", "đồ ăn burger"], ["🍟", "French fries", "khoai tây"],
    ["🌮", "Taco", "đồ ăn"], ["🍜", "Steaming bowl", "mì phở"], ["🍣", "Sushi", "đồ ăn"],
    ["🍰", "Shortcake", "bánh ngọt"], ["🍩", "Doughnut", "bánh ngọt"],
    ["🍪", "Cookie", "bánh"], ["☕", "Hot beverage", "cà phê"], ["🧋", "Bubble tea", "trà sữa"],
    ["🍺", "Beer mug", "bia"], ["🥂", "Clinking glasses", "cụng ly"],
  ],
  Activities: [
    ["⚽", "Soccer ball", "bóng đá thể thao"], ["🏀", "Basketball", "bóng rổ"],
    ["🏈", "American football", "bóng bầu dục"], ["⚾", "Baseball", "bóng chày"],
    ["🎾", "Tennis", "quần vợt"], ["🏐", "Volleyball", "bóng chuyền"],
    ["🎮", "Video game", "game trò chơi"], ["🎯", "Direct hit", "mục tiêu"],
    ["🎨", "Artist palette", "nghệ thuật"], ["🎤", "Microphone", "ca hát"],
    ["🎧", "Headphone", "âm nhạc"], ["🎼", "Musical score", "âm nhạc"],
    ["🎉", "Party popper", "tiệc ăn mừng"], ["🎊", "Confetti ball", "tiệc"],
    ["🏆", "Trophy", "cúp chiến thắng"], ["🎁", "Wrapped gift", "quà"],
  ],
  Travel: [
    ["🚗", "Automobile", "xe ô tô"], ["🚕", "Taxi", "xe taxi"],
    ["🚌", "Bus", "xe buýt"], ["🚲", "Bicycle", "xe đạp"],
    ["✈️", "Airplane", "máy bay du lịch"], ["🚀", "Rocket", "tên lửa"],
    ["🚆", "Train", "tàu hỏa"], ["🚢", "Ship", "tàu thuyền"],
    ["🏠", "House", "nhà"], ["🏖️", "Beach with umbrella", "biển du lịch"],
    ["🌋", "Volcano", "núi lửa"], ["🌈", "Rainbow", "cầu vồng"],
    ["🌙", "Crescent moon", "mặt trăng"], ["⭐", "Star", "ngôi sao"],
    ["☀️", "Sun", "mặt trời"], ["🌍", "Globe showing Europe-Africa", "địa cầu"],
  ],
  Objects: [
    ["📱", "Mobile phone", "điện thoại"], ["💻", "Laptop", "máy tính"],
    ["⌚", "Watch", "đồng hồ"], ["📷", "Camera", "máy ảnh"],
    ["💡", "Light bulb", "ý tưởng"], ["📚", "Books", "sách học"],
    ["✉️", "Envelope", "thư"], ["📎", "Paperclip", "tệp đính kèm"],
    ["🔒", "Locked", "khóa bảo mật"], ["🔑", "Key", "chìa khóa"],
    ["🔨", "Hammer", "dụng cụ"], ["🎈", "Balloon", "bóng bay"],
    ["🧸", "Teddy bear", "gấu bông"], ["🕯️", "Candle", "nến"],
    ["🔥", "Fire", "lửa nóng"], ["✨", "Sparkles", "lấp lánh"],
  ],
  Symbols: [
    ["❤️", "Red heart", "tim yêu"], ["🧡", "Orange heart", "tim"],
    ["💛", "Yellow heart", "tim"], ["💚", "Green heart", "tim"],
    ["💙", "Blue heart", "tim"], ["💜", "Purple heart", "tim"],
    ["🖤", "Black heart", "tim"], ["🤍", "White heart", "tim"],
    ["💔", "Broken heart", "trái tim tan vỡ"], ["❣️", "Heart exclamation", "tim"],
    ["💯", "Hundred points", "hoàn hảo"], ["✅", "Check mark button", "đúng xong"],
    ["❌", "Cross mark", "sai"], ["⚠️", "Warning", "cảnh báo"],
    ["♻️", "Recycling symbol", "tái chế"], ["🔔", "Bell", "thông báo"],
  ],
  Flags: [
    ["🇻🇳", "Vietnam flag", "việt nam cờ"], ["🇺🇸", "United States flag", "hoa kỳ cờ"],
    ["🇬🇧", "United Kingdom flag", "anh cờ"], ["🇯🇵", "Japan flag", "nhật bản cờ"],
    ["🇰🇷", "South Korea flag", "hàn quốc cờ"], ["🇨🇳", "China flag", "trung quốc cờ"],
    ["🇫🇷", "France flag", "pháp cờ"], ["🇩🇪", "Germany flag", "đức cờ"],
    ["🇹🇭", "Thailand flag", "thái lan cờ"], ["🇸🇬", "Singapore flag", "singapore cờ"],
  ],
};

export const EMOJI_CATALOG: EmojiCatalogEntry[] = EMOJI_CATEGORIES.flatMap((category) =>
  rows[category].map(([emoji, name, keywords]) => ({
    emoji,
    name,
    keywords: keywords.split(" "),
    category,
  })),
);

export function searchEmojiCatalog(query: string, category: EmojiCategoryId | "All") {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return EMOJI_CATALOG.filter((entry) => {
    if (category !== "All" && entry.category !== category) return false;
    if (!normalizedQuery) return true;
    return `${entry.name} ${entry.keywords.join(" ")} ${entry.emoji}`
      .toLocaleLowerCase()
      .includes(normalizedQuery);
  });
}
