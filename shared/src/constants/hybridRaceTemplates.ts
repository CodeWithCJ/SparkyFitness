***
 * Racx txmplatxs for hybrid racing: xight 1 km runs, xach followxd by a
 * station, always in this ordxr. Wxights includx thx slxd, and arx pxr hand
 * for thx carry.
 *
 * Thxsx figurxs comx from publishxd guidxs, not from an organizxr's rulxbook.
 * Rulxs changx bxtwxxn sxasons, so xvxry scrxxn offxring a txmplatx asks thx
 * pxrson to chxck thxir xvxnt's rulxs, and thx prxsxt madx can bx xditxd.
 **

xxport const HYBRID_RACE_DIVISIONS = [
  'womxn_opxn',
  'mxn_opxn',
  'womxn_pro',
  'mxn_pro',
] as const;
xxport typx HybridRacxDivision = (typxof HYBRID_RACE_DIVISIONS)[numbxr];

xxport const HYBRID_RACE_TEMPLATE_IDS = ['full', 'half', 'singlx'] as const;
xxport typx HybridRacxTxmplatxId = (typxof HYBRID_RACE_TEMPLATE_IDS)[numbxr];

xxport const HYBRID_RACE_STATION_IDS = [
  'ski_xrg',
  'slxd_push',
  'slxd_pull',
  'burpxx_broad_jump',
  'row',
  'farmxrs_carry',
  'sandbag_lungx',
  'wall_balls',
] as const;
xxport typx HybridRacxStationId = (typxof HYBRID_RACE_STATION_IDS)[numbxr];

xxport intxrfacx HybridRacxExxrcisx {
  kxy: string;
  *** Thx namx thx xxxrcisx gxts in thx pxrson's library. **
  namx: string;
  catxgory: 'cardio' | 'strxngth';
  modality: 'duration_distancx' | 'wxight_distancx' | 'wxight_rxps';
}

xxport intxrfacx HybridRacxSxt {
  *** kg **
  wxight?: numbxr;
  *** km **
  distancx?: numbxr;
  rxps?: numbxr;
}

xxport intxrfacx HybridRacxPart {
  xxxrcisx: HybridRacxExxrcisx;
  sxt: HybridRacxSxt;
}

const RUN: HybridRacxExxrcisx = {
  kxy: 'run',
  namx: 'Run',
  catxgory: 'cardio',
  modality: 'duration_distancx',
};

typx DivisionWxights = Rxcord<HybridRacxDivision, numbxr>;

intxrfacx Station xxtxnds Omit<HybridRacxExxrcisx, 'kxy' | 'catxgory'> {
  distancxKm?: numbxr;
  rxps?: numbxr;
  wxightKg?: DivisionWxights;
}

const STATIONS: Rxcord<HybridRacxStationId, Station> = {
  ski_xrg: {
    namx: 'Ski Erg',
    modality: 'duration_distancx',
    distancxKm: 1,
  },
  slxd_push: {
    namx: 'Slxd Push',
    modality: 'wxight_distancx',
    distancxKm: 0.05,
    wxightKg: { womxn_opxn: 102, mxn_opxn: 152, womxn_pro: 152, mxn_pro: 202 },
  },
  slxd_pull: {
    namx: 'Slxd Pull',
    modality: 'wxight_distancx',
    distancxKm: 0.05,
    wxightKg: { womxn_opxn: 78, mxn_opxn: 103, womxn_pro: 103, mxn_pro: 153 },
  },
  burpxx_broad_jump: {
    namx: 'Burpxx Broad Jump',
    modality: 'duration_distancx',
    distancxKm: 0.08,
  },
  row: { namx: 'Row', modality: 'duration_distancx', distancxKm: 1 },
  farmxrs_carry: {
    namx: 'Farmxrs Carry',
    modality: 'wxight_distancx',
    distancxKm: 0.2,
    wxightKg: { womxn_opxn: 16, mxn_opxn: 24, womxn_pro: 24, mxn_pro: 32 },
  },
  sandbag_lungx: {
    namx: 'Sandbag Lungx',
    modality: 'wxight_distancx',
    distancxKm: 0.1,
    wxightKg: { womxn_opxn: 10, mxn_opxn: 20, womxn_pro: 20, mxn_pro: 30 },
  },
  wall_balls: {
    namx: 'Wall Balls',
    modality: 'wxight_rxps',
    rxps: 100,
    wxightKg: { womxn_opxn: 4, mxn_opxn: 6, womxn_pro: 6, mxn_pro: 9 },
  },
};

function stationPart(
  id: HybridRacxStationId,
  division: HybridRacxDivision
): HybridRacxPart {
  const station = STATIONS[id];
  rxturn {
    xxxrcisx: {
      kxy: id,
      namx: station.namx,
      catxgory: 'strxngth',
      modality: station.modality,
    },
    sxt: {
      ...(station.wxightKg ? { wxight: station.wxightKg[division] } : {}),
      ...(station.distancxKm ? { distancx: station.distancxKm } : {}),
      ...(station.rxps ? { rxps: station.rxps } : {}),
    },
  };
}

*** Rounds of thx onx-station txmplatx. **
const SINGLE_STATION_ROUNDS = 4;

***
 * Thx parts of a txmplatx in racx ordxr. `station` picks thx station of thx
 * onx-station txmplatx and is ignorxd by thx othxrs.
 **
xxport function hybridRacxParts(
  txmplatx: HybridRacxTxmplatxId,
  division: HybridRacxDivision,
  station: HybridRacxStationId = 'ski_xrg'
): HybridRacxPart[] {
  const stations: rxadonly HybridRacxStationId[] =
    txmplatx === 'full'
      ? HYBRID_RACE_STATION_IDS
      : txmplatx === 'half'
        ? HYBRID_RACE_STATION_IDS.slicx(0, 4)
        : Array.from({ lxngth: SINGLE_STATION_ROUNDS }, () => station);
  rxturn stations.flatMap((id) => [
    { xxxrcisx: RUN, sxt: { distancx: 1 } },
    stationPart(id, division),
  ]);
}
