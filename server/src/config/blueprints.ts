/**
 * Server blueprints: a starting structure (categories, channels with topics and rules, extra roles)
 * plus add-on modules the creator switches on or off. The client previews the merged result live;
 * the server builds exactly the same merge (mergeBlueprint) so what you see is what you get.
 */

export interface BlueprintChannel {
  name: string;
  type: 'text' | 'voice';
  topic?: string;
  /** Seconds between one person's messages (see utils/slowMode.ts). */
  slowMode?: number;
  /** Everyone reads, only staff post (announcements, rules). */
  readOnly?: boolean;
  /** Only staff can see it. */
  staffOnly?: boolean;
}

export interface BlueprintCategory {
  name: string;
  emoji?: string;
  /** The whole category is staff-only. */
  staffOnly?: boolean;
  channels: BlueprintChannel[];
}

/** Extra roles beyond Admin / Moderator / Member. 'helper' can tidy chat; 'staff' moderates too. */
export interface BlueprintRole {
  name: string;
  color: string;
  level: 'member' | 'helper' | 'staff';
}

export interface BlueprintModule {
  id: string;
  name: string;
  description: string;
  icon: string;
  categories: BlueprintCategory[];
  roles?: BlueprintRole[];
}

export type BlueprintGroup = 'friends' | 'gaming' | 'learning' | 'creators' | 'work' | 'community';

export interface Blueprint {
  id: string;
  name: string;
  tagline: string;
  group: BlueprintGroup;
  icon: string;
  categories: BlueprintCategory[];
  roles?: BlueprintRole[];
  /** Modules switched on by default (the creator can change them). */
  modules: string[];
}

export const BLUEPRINT_GROUPS: { id: BlueprintGroup; label: string }[] = [
  { id: 'friends', label: 'Friends' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'learning', label: 'Learning' },
  { id: 'creators', label: 'Creators' },
  { id: 'work', label: 'Work' },
  { id: 'community', label: 'Community' },
];

export const MODULES: BlueprintModule[] = [
  {
    id: 'welcome',
    name: 'Welcome & rules',
    description: 'A place newcomers land first: a read-only welcome and rules, then introductions.',
    icon: 'hand',
    categories: [
      {
        name: 'Start here',
        emoji: '👋',
        channels: [
          { name: 'welcome', type: 'text', topic: 'Who we are and how things work here', readOnly: true },
          { name: 'rules', type: 'text', topic: 'Read these before posting', readOnly: true },
          { name: 'introductions', type: 'text', topic: 'Say hi and tell us a bit about you', slowMode: 60 },
        ],
      },
    ],
  },
  {
    id: 'announcements',
    name: 'Announcements',
    description: 'One read-only channel for news, so it never gets buried in chat.',
    icon: 'megaphone',
    categories: [
      {
        name: 'Info',
        emoji: '📣',
        channels: [{ name: 'announcements', type: 'text', topic: 'News from the team', readOnly: true }],
      },
    ],
  },
  {
    id: 'events',
    name: 'Events',
    description: 'A channel for plans plus a stage voice room for the event itself.',
    icon: 'calendar',
    categories: [
      {
        name: 'Events',
        emoji: '📅',
        channels: [
          { name: 'event-plans', type: 'text', topic: 'What’s coming up and who’s in' },
          { name: 'Stage', type: 'voice' },
        ],
      },
    ],
  },
  {
    id: 'voice-lounge',
    name: 'Voice lounge',
    description: 'Drop-in voice rooms: a lounge, a quiet room and an AFK corner.',
    icon: 'speaker',
    categories: [
      {
        name: 'Lounge',
        emoji: '🛋️',
        channels: [
          { name: 'Lounge', type: 'voice' },
          { name: 'Quiet room', type: 'voice' },
          { name: 'AFK', type: 'voice' },
        ],
      },
    ],
  },
  {
    id: 'polls',
    name: 'Polls & feedback',
    description: 'Slow-mode channels for polls and suggestions, so ideas get read.',
    icon: 'poll',
    categories: [
      {
        name: 'Feedback',
        emoji: '🗳️',
        channels: [
          { name: 'polls', type: 'text', topic: 'Vote on what we do next', slowMode: 60 },
          { name: 'suggestions', type: 'text', topic: 'One idea per message', slowMode: 120 },
        ],
      },
    ],
  },
  {
    id: 'media',
    name: 'Media corner',
    description: 'Separate channels for clips, art and music so the main chat stays readable.',
    icon: 'image',
    categories: [
      {
        name: 'Media',
        emoji: '🎞️',
        channels: [
          { name: 'clips', type: 'text', topic: 'Videos and highlights' },
          { name: 'art', type: 'text', topic: 'Things you made or love' },
          { name: 'music', type: 'text', topic: 'What you’re listening to' },
        ],
      },
    ],
  },
  {
    id: 'help',
    name: 'Help desk',
    description: 'A help channel with slow mode and a read-only FAQ, plus a Helper role.',
    icon: 'question',
    roles: [{ name: 'Helper', color: '#1f6a9a', level: 'helper' }],
    categories: [
      {
        name: 'Help',
        emoji: '🙋',
        channels: [
          { name: 'faq', type: 'text', topic: 'Answers to what people ask most', readOnly: true },
          { name: 'help', type: 'text', topic: 'Ask anything; one question per message', slowMode: 30 },
        ],
      },
    ],
  },
  {
    id: 'staff-room',
    name: 'Staff room',
    description: 'A private category only admins and moderators can see.',
    icon: 'shield',
    categories: [
      {
        name: 'Staff',
        emoji: '🛡️',
        staffOnly: true,
        channels: [
          { name: 'staff-chat', type: 'text', topic: 'Moderation talk' },
          { name: 'staff-log', type: 'text', topic: 'Notes on reports and decisions' },
          { name: 'Staff meeting', type: 'voice' },
        ],
      },
    ],
  },
];

export const BLUEPRINTS: Blueprint[] = [
  {
    id: 'default',
    name: 'Start from scratch',
    tagline: 'One text channel, one voice room. Build the rest your way.',
    group: 'friends',
    icon: 'sparkle',
    categories: [
      { name: 'Text channels', channels: [{ name: 'general', type: 'text' }] },
      { name: 'Voice channels', channels: [{ name: 'General', type: 'voice' }] },
    ],
    modules: [],
  },
  {
    id: 'friends',
    name: 'Friends hangout',
    tagline: 'Your group chat, with rooms for plans, photos and late-night calls.',
    group: 'friends',
    icon: 'users',
    categories: [
      {
        name: 'Hangout',
        emoji: '🏠',
        channels: [
          { name: 'chat', type: 'text' },
          { name: 'plans', type: 'text', topic: 'Where and when' },
          { name: 'photos', type: 'text', topic: 'Memories go here' },
        ],
      },
      {
        name: 'Voice',
        emoji: '🎧',
        channels: [
          { name: 'Couch', type: 'voice' },
          { name: 'Night owls', type: 'voice' },
        ],
      },
    ],
    modules: ['events', 'polls'],
  },
  {
    id: 'gaming',
    name: 'Gaming squad',
    tagline: 'Find a team, share clips, jump into ranked together.',
    group: 'gaming',
    icon: 'game',
    roles: [
      { name: 'Captain', color: '#b45f06', level: 'helper' },
      { name: 'Squad', color: '#2f7d32', level: 'member' },
    ],
    categories: [
      {
        name: 'Squad',
        emoji: '🎮',
        channels: [
          { name: 'general', type: 'text' },
          { name: 'lfg', type: 'text', topic: 'Looking for group: game, rank, time', slowMode: 30 },
          { name: 'patch-notes', type: 'text', topic: 'Game updates', readOnly: true },
        ],
      },
      {
        name: 'Voice',
        emoji: '🔊',
        channels: [
          { name: 'Lobby', type: 'voice' },
          { name: 'Ranked', type: 'voice' },
          { name: 'Duo', type: 'voice' },
        ],
      },
    ],
    modules: ['media', 'events'],
  },
  {
    id: 'esports',
    name: 'Esports team',
    tagline: 'Scrims, strategy and VOD review, with a private coaching room.',
    group: 'gaming',
    icon: 'trophy',
    roles: [
      { name: 'Coach', color: '#6a35c9', level: 'staff' },
      { name: 'Player', color: '#1f6a9a', level: 'member' },
      { name: 'Sub', color: '#5f646a', level: 'member' },
    ],
    categories: [
      {
        name: 'Team',
        emoji: '🏆',
        channels: [
          { name: 'strategy', type: 'text', topic: 'Comps, setups and calls' },
          { name: 'scrims', type: 'text', topic: 'Schedule and results' },
          { name: 'vod-review', type: 'text', topic: 'Timestamps and notes' },
        ],
      },
      {
        name: 'Coaching',
        emoji: '📋',
        staffOnly: true,
        channels: [{ name: 'coach-notes', type: 'text' }],
      },
      {
        name: 'Comms',
        emoji: '🎙️',
        channels: [
          { name: 'Team comms', type: 'voice' },
          { name: 'Scrim lobby', type: 'voice' },
        ],
      },
    ],
    modules: ['events'],
  },
  {
    id: 'study',
    name: 'Study group',
    tagline: 'Homework help with slow mode, shared resources and focus rooms.',
    group: 'learning',
    icon: 'book',
    roles: [{ name: 'Mentor', color: '#0b6f63', level: 'helper' }],
    categories: [
      {
        name: 'Study',
        emoji: '📚',
        channels: [
          { name: 'general', type: 'text' },
          { name: 'homework-help', type: 'text', topic: 'Post the question and what you tried', slowMode: 15 },
          { name: 'resources', type: 'text', topic: 'Notes, links, past papers' },
        ],
      },
      {
        name: 'Focus',
        emoji: '🎧',
        channels: [
          { name: 'Focus room', type: 'voice' },
          { name: 'Break room', type: 'voice' },
        ],
      },
    ],
    modules: ['polls'],
  },
  {
    id: 'class',
    name: 'Class or course',
    tagline: 'Read-only lectures and announcements, Q&A, group rooms and office hours.',
    group: 'learning',
    icon: 'graduation',
    roles: [
      { name: 'Teacher', color: '#6a35c9', level: 'staff' },
      { name: 'TA', color: '#0b6f63', level: 'helper' },
      { name: 'Student', color: '#1f6a9a', level: 'member' },
    ],
    categories: [
      {
        name: 'Course',
        emoji: '🎓',
        channels: [
          { name: 'announcements', type: 'text', topic: 'Deadlines and changes', readOnly: true },
          { name: 'lectures', type: 'text', topic: 'Slides and recordings', readOnly: true },
          { name: 'assignments', type: 'text' },
          { name: 'q-and-a', type: 'text', topic: 'Ask about the material', slowMode: 15 },
        ],
      },
      {
        name: 'Groups',
        emoji: '👥',
        channels: [
          { name: 'group-1', type: 'text' },
          { name: 'group-2', type: 'text' },
        ],
      },
      {
        name: 'Rooms',
        emoji: '🏫',
        channels: [
          { name: 'Office hours', type: 'voice' },
          { name: 'Study hall', type: 'voice' },
        ],
      },
    ],
    modules: ['staff-room'],
  },
  {
    id: 'creators',
    name: 'Creators & art',
    tagline: 'Show finished work, share WIPs and get feedback that isn’t buried.',
    group: 'creators',
    icon: 'paint',
    roles: [
      { name: 'Curator', color: '#b0306a', level: 'helper' },
      { name: 'Artist', color: '#b45f06', level: 'member' },
    ],
    categories: [
      {
        name: 'Studio',
        emoji: '🎨',
        channels: [
          { name: 'showcase', type: 'text', topic: 'Finished pieces only' },
          { name: 'wip', type: 'text', topic: 'Works in progress' },
          { name: 'feedback', type: 'text', topic: 'Say what kind of feedback you want', slowMode: 60 },
        ],
      },
      { name: 'Voice', emoji: '🖌️', channels: [{ name: 'Draw together', type: 'voice' }] },
    ],
    modules: ['welcome', 'events'],
  },
  {
    id: 'music',
    name: 'Band & music',
    tagline: 'Setlists, lyrics, recordings and a rehearsal room.',
    group: 'creators',
    icon: 'music',
    categories: [
      {
        name: 'Band',
        emoji: '🎸',
        channels: [
          { name: 'setlist', type: 'text' },
          { name: 'lyrics', type: 'text' },
          { name: 'recordings', type: 'text' },
          { name: 'gigs', type: 'text', topic: 'Dates and venues' },
        ],
      },
      {
        name: 'Rooms',
        emoji: '🥁',
        channels: [
          { name: 'Rehearsal', type: 'voice' },
          { name: 'Jam', type: 'voice' },
        ],
      },
    ],
    modules: ['events'],
  },
  {
    id: 'dev',
    name: 'Dev team',
    tagline: 'Releases, reviews and bugs in their own channels, with standup and pairing rooms.',
    group: 'work',
    icon: 'code',
    roles: [
      { name: 'Maintainer', color: '#6a35c9', level: 'staff' },
      { name: 'Contributor', color: '#0b6f63', level: 'helper' },
    ],
    categories: [
      {
        name: 'Project',
        emoji: '💻',
        channels: [
          { name: 'dev', type: 'text' },
          { name: 'code-review', type: 'text', topic: 'Link the PR and what to look at' },
          { name: 'bugs', type: 'text', topic: 'Steps, expected, actual' },
          { name: 'releases', type: 'text', topic: 'Changelogs', readOnly: true },
        ],
      },
      {
        name: 'Calls',
        emoji: '📞',
        channels: [
          { name: 'Standup', type: 'voice' },
          { name: 'Pairing', type: 'voice' },
        ],
      },
    ],
    modules: ['announcements', 'help'],
  },
  {
    id: 'work',
    name: 'Work project',
    tagline: 'Tasks, docs and a meeting room for a small team.',
    group: 'work',
    icon: 'briefcase',
    roles: [{ name: 'Lead', color: '#6a35c9', level: 'staff' }],
    categories: [
      {
        name: 'Work',
        emoji: '🗂️',
        channels: [
          { name: 'general', type: 'text' },
          { name: 'tasks', type: 'text', topic: 'Who does what by when' },
          { name: 'docs', type: 'text', topic: 'Links to the source of truth' },
          { name: 'random', type: 'text' },
        ],
      },
      {
        name: 'Rooms',
        emoji: '📞',
        channels: [
          { name: 'Meeting room', type: 'voice' },
          { name: 'Focus time', type: 'voice' },
        ],
      },
    ],
    modules: ['announcements'],
  },
  {
    id: 'bookclub',
    name: 'Book club',
    tagline: 'This month’s read, a spoiler channel and discussion nights.',
    group: 'community',
    icon: 'book',
    roles: [{ name: 'Host', color: '#b45f06', level: 'helper' }],
    categories: [
      {
        name: 'Reading',
        emoji: '📖',
        channels: [
          { name: 'current-read', type: 'text', topic: 'This month’s book, no spoilers' },
          { name: 'spoilers', type: 'text', topic: 'Finished it? Talk here' },
          { name: 'recommendations', type: 'text' },
        ],
      },
      { name: 'Voice', emoji: '☕', channels: [{ name: 'Discussion night', type: 'voice' }] },
    ],
    modules: ['events', 'polls'],
  },
  {
    id: 'fandom',
    name: 'Fan community',
    tagline: 'News, fan art and watch parties, with rules and a staff room built in.',
    group: 'community',
    icon: 'heart',
    roles: [{ name: 'Veteran', color: '#b0306a', level: 'member' }],
    categories: [
      {
        name: 'Community',
        emoji: '💬',
        channels: [
          { name: 'general', type: 'text' },
          { name: 'news', type: 'text', topic: 'Official news and leaks (marked)', readOnly: true },
          { name: 'fan-art', type: 'text' },
          { name: 'off-topic', type: 'text' },
        ],
      },
      {
        name: 'Voice',
        emoji: '🍿',
        channels: [
          { name: 'General', type: 'voice' },
          { name: 'Watch party', type: 'voice' },
        ],
      },
    ],
    modules: ['welcome', 'staff-room', 'events'],
  },
  {
    id: 'local',
    name: 'Local club',
    tagline: 'Meetups, a slow-mode marketplace and a club room for your neighbourhood or team.',
    group: 'community',
    icon: 'pin',
    categories: [
      {
        name: 'Club',
        emoji: '📍',
        channels: [
          { name: 'general', type: 'text' },
          { name: 'meetups', type: 'text', topic: 'Where we’re meeting next' },
          { name: 'marketplace', type: 'text', topic: 'Buy, sell, swap. One post per item', slowMode: 300 },
        ],
      },
      { name: 'Voice', emoji: '🏡', channels: [{ name: 'Club room', type: 'voice' }] },
    ],
    modules: ['announcements', 'events'],
  },
];

/**
 * Template + chosen modules -> one structure. Module categories follow the template's; a channel
 * name+type that already exists is not added twice; extra roles are unique by name.
 */
export function mergeBlueprint(
  blueprint: Blueprint,
  moduleIds: string[]
): { categories: BlueprintCategory[]; roles: BlueprintRole[] } {
  const chosen = MODULES.filter((m) => moduleIds.includes(m.id));
  // "Start here" modules go first, the staff room last; the rest follow the template
  const first = chosen.filter((m) => m.id === 'welcome' || m.id === 'announcements');
  const last = chosen.filter((m) => m.id === 'staff-room');
  const middle = chosen.filter((m) => !first.includes(m) && !last.includes(m));
  const seen = new Set<string>();
  const categories: BlueprintCategory[] = [];
  const add = (cats: BlueprintCategory[]) => {
    for (const c of cats) {
      const channels = c.channels.filter((ch) => {
        const key = `${ch.type}:${ch.name.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (channels.length) categories.push({ ...c, channels });
    }
  };
  for (const m of first) add(m.categories);
  add(blueprint.categories);
  for (const m of [...middle, ...last]) add(m.categories);

  const roles: BlueprintRole[] = [];
  for (const r of [...(blueprint.roles ?? []), ...chosen.flatMap((m) => m.roles ?? [])])
    if (!roles.some((x) => x.name.toLowerCase() === r.name.toLowerCase())) roles.push(r);
  return { categories, roles };
}
