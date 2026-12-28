/**
 * Emoji for Social's text fields: what the picker shows, what `:name` finds and
 * what typed smileys turn into. The names are search terms, in English as on
 * other networks; the picker itself needs none.
 */

export interface EmojiEntry {
  emoji: string;
  /** Search terms; the first is its `:name:`. */
  names: string[];
}

export type EmojiGroupId =
  'smileys' | 'gestures' | 'activity' | 'food' | 'nature' | 'objects';

const GROUPS: Record<EmojiGroupId, string> = {
  smileys: `😀 grinning happy|😃 smiley happy|😄 smile happy|😁 grin|😆 laughing|😅 sweat_smile relief|😂 joy laugh tears|🤣 rofl laugh|🙂 slight_smile|🙃 upside_down|😉 wink|😊 blush happy|😇 innocent angel|🥰 loved hearts|😍 heart_eyes love|🤩 star_struck wow|😘 kiss|😋 yum tasty|😛 tongue|😜 winky_tongue|🤪 zany crazy|🤗 hug|🤭 giggle|🤫 shush quiet|🤔 thinking hmm|🤨 raised_eyebrow|😐 neutral|😑 expressionless|😶 no_mouth|😏 smirk|😒 unamused|🙄 eye_roll|😬 grimace|😌 relieved calm|😔 pensive sad|😪 sleepy|🤤 drool hungry|😴 sleeping tired|😷 mask sick|🤒 fever sick|🤕 hurt injury|🤢 nauseated|🥵 hot heat|🥶 cold freezing|🥴 woozy|😵 dizzy|🤯 mind_blown|🥳 party celebrate|😎 cool sunglasses|🤓 nerd|😕 confused|😟 worried|🙁 frown sad|😮 surprised wow|😲 astonished|🥺 pleading|😢 cry sad|😭 sob crying|😤 triumph determined|😠 angry|😡 rage mad|😱 scream|😓 sweat|😩 weary|😫 exhausted tired|🥱 yawn tired|🥲 happy_tear|😈 devil|💀 skull dead|🤖 robot`,
  gestures: `👍 thumbs_up yes like|👎 thumbs_down no|👌 ok_hand|✌️ victory peace|🤞 fingers_crossed luck|🤟 love_you|🤘 rock_on|🤙 call_me shaka|👋 wave hello|👏 clap bravo|🙌 raised_hands hooray|🙏 pray thanks please|🤝 handshake deal|💪 muscle strong flex|👊 fist_bump punch|✊ fist|👉 point_right|👆 point_up|👇 point_down|🫶 heart_hands|🤷 shrug|🤦 facepalm|🙋 raising_hand|🙇 bow|❤️ heart love|🧡 orange_heart|💛 yellow_heart|💚 green_heart|💙 blue_heart|💜 purple_heart|🖤 black_heart|🤍 white_heart|💔 broken_heart|💕 two_hearts|💖 sparkling_heart|💯 hundred perfect|💥 boom|💦 sweat_drops|💨 dash fast|💤 zzz sleep`,
  activity: `🏃 running run jog|🚶 walking walk|🚴 cycling bike ride|🚵 mountain_biking|🏊 swimming swim|🏋️ lifting weights gym|🤸 cartwheel gymnastics|🧘 yoga meditate|🧗 climbing|🥾 hiking hike boot|⛷️ skiing ski|🏂 snowboard|🏄 surfing|🚣 rowing row|🤽 water_polo|🤾 handball|⛹️ basketball_player|🏇 horse_riding|🕺 dancing dance|💃 dancer dance|🥊 boxing|🥋 martial_arts judo|⚽ soccer football|🏀 basketball|🏈 american_football|⚾ baseball|🎾 tennis|🏐 volleyball|🏉 rugby|🏓 ping_pong|🏸 badminton|🏒 hockey|🏏 cricket|⛳ golf|🏹 archery|🎣 fishing|🛹 skateboard|⛸️ ice_skate|🏆 trophy win|🥇 gold first medal|🥈 silver second|🥉 bronze third|🏅 medal|🎯 target goal bullseye|🏁 finish checkered_flag race|👟 sneaker shoe|🩳 shorts|🎽 running_shirt|⏱️ stopwatch time|📈 chart_up progress|🔥 fire streak lit|⚡ zap energy|🎉 tada party|🎊 confetti|🎂 birthday cake|🎁 gift|🎈 balloon`,
  food: `🍎 apple|🍏 green_apple|🍐 pear|🍊 orange|🍋 lemon|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🫐 blueberries|🍒 cherries|🍑 peach|🥭 mango|🍍 pineapple|🥥 coconut|🥝 kiwi|🍅 tomato|🥑 avocado|🥦 broccoli|🥬 leafy_green|🥒 cucumber|🌶️ hot_pepper spicy|🌽 corn|🥕 carrot|🥔 potato|🍠 sweet_potato|🧄 garlic|🧅 onion|🍄 mushroom|🥜 peanuts nuts|🍞 bread toast|🥐 croissant|🥖 baguette|🥨 pretzel|🥯 bagel|🥞 pancakes|🧇 waffle|🧀 cheese|🍖 meat|🍗 chicken poultry|🥩 steak|🥓 bacon|🍔 burger|🍟 fries|🍕 pizza|🌭 hot_dog|🥪 sandwich|🌮 taco|🌯 burrito|🥙 pita|🥚 egg|🍳 cooking fried_egg|🥘 stew|🍲 pot_of_food soup|🥣 bowl cereal porridge|🥗 salad|🍿 popcorn|🍱 bento|🍙 rice_ball|🍚 rice|🍛 curry|🍜 ramen noodles|🍝 pasta spaghetti|🍣 sushi|🍤 shrimp|🥟 dumpling|🍦 ice_cream|🍩 donut|🍪 cookie|🍰 cake_slice|🧁 cupcake|🍫 chocolate|🍬 candy|🍯 honey|🥛 milk|☕ coffee|🍵 tea|🧃 juice|🥤 cup_with_straw shake soda|🧋 bubble_tea|🍺 beer|🍷 wine|🥂 cheers|💧 water droplet|🧂 salt|🍽️ plate dinner`,
  nature: `☀️ sunny sun|🌤️ partly_sunny|☁️ cloud|🌧️ rain|⛈️ storm|❄️ snowflake snow|🌈 rainbow|🌙 moon night|⭐ star|🌟 glowing_star|✨ sparkles|🌅 sunrise|🌄 mountain_sunrise|🏔️ mountain|🏖️ beach|🏕️ camping|🌊 ocean wave_water sea|🌍 earth world|🌸 blossom|🌹 rose|🌻 sunflower|🌱 seedling plant|🌲 tree|🌴 palm_tree|🍀 four_leaf_clover luck|🍂 fallen_leaf autumn|🐶 dog|🐱 cat|🐴 horse|🐻 bear|🦁 lion|🐢 turtle slow|🐇 rabbit|🐝 bee|🦋 butterfly`,
  objects: `📷 camera photo|🎵 music note|🎧 headphones|📚 books|💼 work briefcase|🏠 house home|🏥 hospital|🚗 car|✈️ airplane travel|🚲 bicycle|🗺️ map|📍 pin location|⏰ alarm_clock|📅 calendar|📝 memo note|💡 idea bulb|🔔 bell|🔒 lock|🔑 key|🛌 bed rest|🚿 shower|🛁 bath|💊 pill|🩹 bandage|🩺 stethoscope|⚖️ scale balance|✅ check done|❌ cross_mark no|⚠️ warning|❓ question|❗ exclamation|➡️ arrow_right|⬆️ arrow_up|⬇️ arrow_down|🔁 repeat|🆕 new|🚀 rocket`,
};

export const EMOJI_GROUPS: { id: EmojiGroupId; items: EmojiEntry[] }[] = (
  Object.keys(GROUPS) as EmojiGroupId[]
).map((id) => ({
  id,
  items: GROUPS[id].split('|').map((line) => {
    const [emoji = '', ...names] = line.split(' ');
    return { emoji, names };
  }),
}));

const NO_MATCH = 4;
const ALL = EMOJI_GROUPS.flatMap((group) => group.items);

/** Best matches first: a whole name, then a name's start, then any part. */
export function searchEmoji(query: string, limit = 60): EmojiEntry[] {
  const term = query.trim().toLowerCase().replace(/\s+/g, '_');
  if (!term) return [];
  const rank = ({ names }: EmojiEntry) => {
    if (names.includes(term)) return 0;
    if (names[0]?.startsWith(term)) return 1;
    if (names.some((name) => name.startsWith(term))) return 2;
    return names.some((name) => name.includes(term)) ? 3 : NO_MATCH;
  };
  return ALL.map((entry) => ({ entry, rank: rank(entry) }))
    .filter((found) => found.rank < NO_MATCH)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((found) => found.entry);
}

const SMILEYS: Record<string, string> = {
  ':)': '🙂',
  ':(': '🙁',
  ';)': '😉',
  ':D': '😄',
  ':P': '😛',
  ':O': '😮',
  ':/': '😕',
  ':*': '😘',
  ":'(": '😢',
};

/**
 * The emoji for a smiley or `:name:` that `before`, the text up to the caret,
 * has just been completed with. `start` is where it begins; what follows it in
 * `before` (the space after `:p`) is `suffix`, and is kept.
 */
export function matchTypedEmoji(
  before: string
): { start: number; emoji: string; suffix: string } | null {
  const named = /(?:^|\s)(:([a-z0-9_]+):)$/.exec(before);
  if (named) {
    const entry = ALL.find(({ names }) => names.includes(named[2]!));
    return entry
      ? {
          start: before.length - named[1]!.length,
          emoji: entry.emoji,
          suffix: '',
        }
      : null;
  }
  // Lower-case letters wait for a space, so `:people` can still be typed.
  const smiley = /(?:^|\s)([:;]'?-?[()DPO/*]|[:;]-?[dpo](?=\s))(\s?)$/.exec(
    before
  );
  if (!smiley) return null;
  const emoji = SMILEYS[smiley[1]!.replace('-', '').toUpperCase()];
  if (!emoji) return null;
  const suffix = smiley[2]!;
  return {
    start: before.length - suffix.length - smiley[1]!.length,
    emoji,
    suffix,
  };
}

/** The `@name` or `:emoji` being typed at the caret, for a list of matches. */
export function openTrigger(
  before: string
): { kind: 'mention' | 'emoji'; query: string; start: number } | null {
  const mention = /(?:^|[^a-z0-9_@./\\])@([a-z0-9_]{0,30})$/i.exec(before);
  const emoji = mention ? null : /(?:^|\s):([a-z0-9_]{2,20})$/.exec(before);
  const query = mention?.[1] ?? emoji?.[1];
  if (query === undefined) return null;
  return {
    kind: mention ? 'mention' : 'emoji',
    query,
    start: before.length - query.length - 1,
  };
}
