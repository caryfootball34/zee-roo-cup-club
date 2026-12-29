/* ============================================================
   ZEE ROO CUP CLUB: league settings you can edit.
   Anything left as "" or null shows as a blank placeholder.
   ============================================================ */
window.ZRC_CONFIG = {
  leagueId: 1525807,
  season: "auto",            // "auto" picks the current NFL season, or put a year like 2026

  /* ---------- Theme words (change these with the theme) ---------- */
  theme: {
    siteTitle: "Zee Roo Cup Club",
    tagline: "Ten managers. One cup. Free refills for life.",
    liveTab: "Live",
    headlinesTitle: "Pump Talk",
    nextUpTitle: "On the Pumps",
    donutTab: "Donut Watch",
    donutSafe: "Safe from donut watch",
    hallOfShame: "Donut Hall of Shame",
    parlayTab: "Parlay",
    parlayTitle: "The Scratch-Off",
    pickTab: "Clerk's Pick",
    pickTitle: "The Overnight Clerk Picks",
    bracketTab: "Bracket",
    championTitle: "Cup Holder",
    toiletBowl: "The Drip Tray",          // losers bracket name
    placementGames: "Placement Games",
    winningsTab: "Winnings",
    winningsTitle: "The Register",
    managersTab: "Managers",
    historyTab: "History",
    rulesTab: "Rules",
    footer: "Data straight from ESPN. Refills not guaranteed."
  },

  /* ---------- Managers ----------
     Keyed by ESPN member id. Fill in a nickname or bio whenever.
     (Leaving nickname blank uses their ESPN first name.) */
  managers: {
    "{4B64CFDD-95D9-482F-B3C5-262E4CEB576D}": { nickname: "", bio: "" },
    "{CC42CF92-6058-4B6C-82CF-926058AB6C71}": { nickname: "", bio: "" },
    "{71CD9DD4-4620-4945-A8F4-3F37D81769BB}": { nickname: "", bio: "" },
    "{7EA86EFB-8DD2-45FA-A86E-FB8DD225FA08}": { nickname: "", bio: "" },
    "{549BB426-7CC9-41D0-AD8F-C2F798260DDA}": { nickname: "", bio: "" },
    "{63B48687-B2FB-4E5E-BD06-BDB16B84CED6}": { nickname: "", bio: "" },
    "{E50D5C43-2543-4108-8B6C-F56B88EBEDE2}": { nickname: "CJ", bio: "" },
    "{701CF8C1-563F-423B-80C1-8D217CAC485C}": { nickname: "CJ", bio: "" },
    "{4947BE9A-200D-4C9F-87BE-9A200DAC9F48}": { nickname: "", bio: "" },
    "{7FBB5196-41E5-4B98-BB51-9641E58B9808}": { nickname: "", bio: "" },
    "{36F838B6-4315-4A1F-B838-B643155A1FDD}": { nickname: "", bio: "" }
  },

  /* ---------- Winnings (cash; ESPN's entry fee is ignored) ----------
     buyIns: the cash buy-in starting that season. It carries forward until the
     next entry, so only add a line when the buy-in changes, e.g.  2028: 150
     Pot = buy-in x number of teams. Payouts are a share of the pot. */
  winnings: {
    buyIns: {
      2016: 100,
      2026: 120
    },
    payouts: [
      { label: "Champion",  key: "champion",   percent: 70 },
      { label: "Runner-up", key: "runnerUp",   percent: 20 },
      { label: "3rd place", key: "thirdPlace", percent: 10 }
    ],
    /* who: "regSeasonLast" = last in the regular season standings,
            "finalLast"     = last in the final standings (after the playoffs) */
    punishments: [
      { title: "The Beer Mile",     who: "regSeasonLast", description: "Chug a beer before each quarter mile." },
      { title: "The Tall-Boy Lap",  who: "finalLast",     description: "Chug a tall boy, then run a lap." }
    ]
  },

  /* ---------- Weekly parlay ----------
     Each week's lowest scorer places it the following week, one leg per team.
     apiUrl: the Google Sheet web app link (see parlay-sheet/SETUP.md).
     pastNearMisses: from before this tab existed. Owners are ESPN member ids. */
  parlay: {
    stake: 10,
    apiUrl: "https://script.google.com/macros/s/AKfycbyAInCCMJUS8KYSzUdhGR4FVO62uO6L1jQdhdFSi4dKUWCrdmxz4gOXcxVSdxSTW7ySUg/exec",
    pastNearMisses: [
      { owners: ["{E50D5C43-2543-4108-8B6C-F56B88EBEDE2}"] },   // CJ
      { owners: ["{7FBB5196-41E5-4B98-BB51-9641E58B9808}"] }    // Jake
    ]
  },

  /* ---------- League rules ----------
     Add as many as you like: { title: "Trades", body: "..." } */
  rules: [],

  /* ---------- History ESPN won't share ----------
     ESPN only returns public seasons (2024 onward for this league).
     Fill older seasons in by hand; blank ones still show.
     Type the team name, owner name or nickname, so winnings add up per person. */
  manualHistory: [
    { season: 2023, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2022, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2021, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2020, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2019, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2018, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2017, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" },
    { season: 2016, champion: "", runnerUp: "", thirdPlace: "", lastPlace: "", note: "" }
  ]
};
