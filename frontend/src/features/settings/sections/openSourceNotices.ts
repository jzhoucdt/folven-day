export const repositoryUrl = 'https://github.com/jzhoucdt/folven-day';
export const licenseUrl = 'https://github.com/jzhoucdt/folven-day/blob/main/LICENSE';
export const noticesUrl = 'https://github.com/jzhoucdt/folven-day/blob/main/THIRD_PARTY_NOTICES.md';

export const openSourceNotices = [
  {
    title: 'settings.about.notices.frontend',
    entries: [
      ['React / React DOM', 'Meta Platforms, Inc.', 'MIT'],
      ['Tailwind CSS', 'Tailwind Labs, Inc.', 'MIT'],
      ['Zustand', 'Paul Henschel & contributors', 'MIT'],
      ['Dexie.js', 'David Fahlander', 'Apache-2.0'],
      ['Motion', 'Motion B.V.', 'MIT'],
      ['Lucide (lucide-react / Feather)', 'Lucide Contributors / Cole Bemis', 'ISC / MIT'],
      ['Vite', 'Evan You & contributors', 'MIT'],
      ['Tauri 2.x', 'Tauri Programme / Commons Conservancy', 'Apache-2.0 OR MIT'],
    ],
  },
  {
    title: 'settings.about.notices.backend',
    entries: [
      ['FastAPI', 'Sebastián Ramírez', 'MIT'],
      ['Starlette', 'Encode OSS Ltd', 'BSD-3-Clause'],
      ['SQLAlchemy', 'SQLAlchemy contributors', 'MIT'],
      ['Alembic', 'SQLAlchemy contributors', 'MIT'],
      ['Pydantic', 'Pydantic contributors', 'MIT'],
      ['Pillow', "Jeffrey 'Alex' Clark & PIL contributors", 'MIT-CMU'],
      ['pillow-avif-plugin', '© 2021 Frankie Dintino', 'BSD-2-Clause', 'settings.about.notices.avif'],
    ],
  },
  {
    title: 'settings.about.notices.android',
    entries: [
      ['Capacitor (@capacitor/core, @capacitor/android)', 'Drifty Co.', 'MIT'],
      ['Apache Cordova (cordova-android)', 'The Apache Software Foundation', 'Apache-2.0'],
      ['AndroidX & OkHttp', 'Google / Block (Square)', 'Apache-2.0'],
    ],
  },
] as const;
