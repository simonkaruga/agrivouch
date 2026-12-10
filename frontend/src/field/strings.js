// Every visible string in the field app, in English and Swahili.
export const STRINGS = {
  en: {
    title: 'Agrivouch Field', register: 'Register farmer', spray: 'Spray', scouting: 'Scouting', harvest: 'Harvest',
    delivery: 'Delivery', intake: 'Intake QC', scan: 'Scan QR', sync: 'Sync now', syncing: 'Syncing…',
    pending: 'Waiting to send', lastSync: 'Last sync', never: 'Never', online: 'Online', offline: 'Offline',
    switchOfficer: 'Switch officer', signIn: 'Sign in', phone: 'Phone number', pin: 'PIN', signInFailed: 'Wrong phone or PIN',
    language: 'Kiswahili', back: 'Back', save: 'Save', saved: 'Saved. It will be sent when you sync.', rejected: 'Not accepted',
    cycle: 'Crop cycle', product: 'Product', when: 'Date and time', check: 'Check', recordAnyway: 'Record anyway',
    cacheDate: 'Rules on this phone from', noCache: 'No rules on this phone yet. Sync once while online.',
    serverRecheck: 'Server re-check', comingSoon: 'This screen is coming next.', signOut: 'Sign out',
    syncedOk: 'Sent', syncFailed: 'Could not send. Will try again.',
  },
  sw: {
    title: 'Agrivouch Shambani', register: 'Sajili mkulima', spray: 'Dawa', scouting: 'Ukaguzi wa wadudu', harvest: 'Mavuno',
    delivery: 'Mzigo', intake: 'Ukaguzi wa ubora', scan: 'Changanua QR', sync: 'Tuma sasa', syncing: 'Inatuma…',
    pending: 'Zinasubiri kutumwa', lastSync: 'Ilitumwa mwisho', never: 'Bado', online: 'Mtandaoni', offline: 'Nje ya mtandao',
    switchOfficer: 'Badilisha afisa', signIn: 'Ingia', phone: 'Namba ya simu', pin: 'PIN', signInFailed: 'Simu au PIN si sahihi',
    language: 'English', back: 'Rudi', save: 'Hifadhi', saved: 'Imehifadhiwa. Itatumwa ukituma.', rejected: 'Haikukubaliwa',
    cycle: 'Msimu wa zao', product: 'Dawa', when: 'Tarehe na saa', check: 'Kagua', recordAnyway: 'Rekodi hata hivyo',
    cacheDate: 'Kanuni kwenye simu hii za', noCache: 'Hakuna kanuni kwenye simu hii bado. Tuma mara moja ukiwa mtandaoni.',
    serverRecheck: 'Ukaguzi wa seva', comingSoon: 'Skrini hii inakuja.', signOut: 'Toka',
    syncedOk: 'Zimetumwa', syncFailed: 'Imeshindwa kutuma. Itajaribu tena.',
  },
}
export const strings = (lang) => STRINGS[lang === 'sw' ? 'sw' : 'en']
