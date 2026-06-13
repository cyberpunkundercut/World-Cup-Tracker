// app.mobile.js
"use strict";

/* ============================================================
   ROUND KEYS + LABELS
============================================================ */
function getRoundKeysForFormat(fmt) {
  if (fmt === 48) {
    return [
      "groupstage",
      "round32",
      "round16",
      "quarterfinals",
      "semifinals",
      "thirdplace",
      "final"
    ];
  }
  return [
    "groupstage",
    "round16",
    "quarterfinals",
    "semifinals",
    "thirdplace",
    "final"
  ];
}

let ROUND_KEYS = getRoundKeysForFormat(32);

const ROUND_LABELS = {
  groupstage: "Group Stage",
  round32: "Round of 32",
  round16: "Round of 16",
  quarterfinals: "Quarterfinals",
  semifinals: "Semifinals",
  thirdplace: "Third Place",
  final: "Final"
};

/* ============================================================
   GLOBAL STATE
============================================================ */
let worldCupsList = [];
let currentWorldCup = null;
let finishedCurrentRound = "groupstage";
let currentIndex = 0; // index in worldCupsList for < / >
let overlayMode = "bracket"; // "bracket" | "report"

/* ============================================================
   DOM HELPER
============================================================ */
function $(id) {
  return document.getElementById(id);
}

/* ============================================================
   TEAM HELPERS
============================================================ */
function findTeamName(worldcup, id) {
  if (!id) return "";
  const groups = worldcup?.teams?.groups || [];
  for (const g of groups) {
    for (const t of g.teams) {
      if (t.id === id) return t.name;
    }
  }
  return id || "";
}

/* ============================================================
   FORMAT DETECTOR
============================================================ */
function detectWorldCupFormat(worldcup) {
  const groups = worldcup?.teams?.groups || [];
  const totalTeams = groups.reduce(
    (sum, g) => sum + (g.teams?.length || 0),
    0
  );
  if (totalTeams === 24) return 24;
  if (totalTeams === 32) return 32;
  if (totalTeams === 48) return 48;
  return 32;
}

/* ============================================================
   GROUP TABLE + STANDINGS
============================================================ */
function computeGroupTable(teamIds, teamList, matches, format) {
  const table = {};
  const f = Number(format);
  const pointsPerWin = (f === 24 ? 2 : 3);

  teamList.forEach(t => {
    table[t.id] = {
      id: t.id,
      name: t.name,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDiff: 0,
      points: 0
    };
  });

  matches.forEach(m => {
    if (!teamIds.includes(m.team1) || !teamIds.includes(m.team2)) return;
    if (m.score1 == null || m.score2 == null) return;

    const home = table[m.team1];
    const away = table[m.team2];

    home.played++;
    away.played++;

    home.goalsFor += m.score1;
    home.goalsAgainst += m.score2;
    home.goalDiff = home.goalsFor - home.goalsAgainst;

    away.goalsFor += m.score2;
    away.goalsAgainst += m.score1;
    away.goalDiff = away.goalsFor - away.goalsAgainst;

    if (m.score1 > m.score2) {
      home.wins++;
      home.points += pointsPerWin;
      away.losses++;
    } else if (m.score2 > m.score1) {
      away.wins++;
      away.points += pointsPerWin;
      home.losses++;
    } else {
      home.draws++;
      away.draws++;
      home.points++;
      away.points++;
    }
  });

  return Object.values(table);
}

function sortGroupTable(table) {
  return table.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.name.localeCompare(b.name);
  });
}

function computeAllGroupStandings(worldcup) {
  const groups = worldcup?.teams?.groups || [];
  const matches = worldcup?.season?.groupstage?.matches || [];
  const format = worldcup?.format || 32;

  const standings = [];

  groups.forEach(group => {
    const teamIds = (group.teams || []).map(t => t.id);
    const table = computeGroupTable(teamIds, group.teams, matches, format);
    const sorted = sortGroupTable([...table]);

    sorted.forEach((row, index) => {
      row.place = group.id + (index + 1);
      row.groupId = group.id;
      row.goalDiff = row.goalsFor - row.goalsAgainst;
    });

    standings.push({
      groupId: group.id,
      table: sorted
    });
  });

  return standings;
}

/* ============================================================
   QUALIFIERS ENGINE (VIEWER VERSION)
============================================================ */
function processWorldCupAuto(worldcup) {
  const format = worldcup.format || detectWorldCupFormat(worldcup);
  const groupStandings = computeAllGroupStandings(worldcup);
  const matches = worldcup?.season?.groupstage?.matches || [];
  const hasAnyScore = matches.some(m => m.score1 != null && m.score2 != null);

  const qualifiers = {
    round32: { direct: [], thirds: [] },
    round16: { direct: [], thirds: [], matrixThirdPlaces: [] },
    eliminatedGroups: []
  };

  const placeMap = {};
  const memory = { auto: [], thirdsOrdered: [], bestThirdsOrdered: [] };

  if (!hasAnyScore) {
    return {
      format: { teams: format },
      groups: groupStandings,
      qualifiers,
      placeMap,
      memory,
      drawingLots: { needed: false, groupId: null, teams: [], winner: null }
    };
  }

  // 32-team: top 2 advance
  if (format === 32) {
    groupStandings.forEach(g => {
      const t = g.table;
      qualifiers.round16.direct.push(t[0].place, t[1].place);
      qualifiers.eliminatedGroups.push(t[2].id, t[3].id);
    });

    qualifiers.round16.direct.forEach(p => {
      const teamId = groupStandings
        .flatMap(g => g.table)
        .find(r => r.place === p)?.id;
      if (teamId) placeMap[p] = teamId;
    });

    memory.auto = [...qualifiers.round16.direct];

    return {
      format: { teams: format },
      groups: groupStandings,
      qualifiers,
      placeMap,
      memory,
      drawingLots: { needed: false, groupId: null, teams: [], winner: null }
    };
  }

  // 24-team / 48-team: top 2 auto, 3rd sorted
  if (format === 24 || format === 48) {
    const thirds = [];

    groupStandings.forEach(g => {
      const t = g.table;
      qualifiers[format === 48 ? "round32" : "round16"].direct.push(
        t[0].place,
        t[1].place
      );

      thirds.push({
        id: t[2].id,
        name: t[2].name,
        groupId: g.groupId,
        points: t[2].points,
        goalDiff: t[2].goalDiff,
        goalsFor: t[2].goalsFor,
        place: t[2].place
      });

      qualifiers.eliminatedGroups.push(t[3].id);
    });

    thirds.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
      if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
      return a.name.localeCompare(b.name);
    });

    if (format === 24) {
      const bestFour = thirds.slice(0, 4);
      qualifiers.round16.thirds = bestFour.map(t => t.place);
      memory.thirdsOrdered = thirds.map(t => t.place);
      memory.bestThirdsOrdered = bestFour.map(t => t.place);

      const qualifiedPlaces = [
        ...qualifiers.round16.direct,
        ...qualifiers.round16.thirds
      ];

      groupStandings.forEach(g => {
        g.table.forEach(r => {
          if (qualifiedPlaces.includes(r.place)) {
            placeMap[r.place] = r.id;
          }
        });
      });
    } else {
      const bestEight = thirds.slice(0, 8);
      qualifiers.round32.thirds = bestEight.map(t => t.place);

      const qualifiedPlaces = [
        ...qualifiers.round32.direct,
        ...qualifiers.round32.thirds
      ];

      groupStandings.forEach(g => {
        g.table.forEach(r => {
          if (qualifiedPlaces.includes(r.place)) {
            placeMap[r.place] = r.id;
          }
        });
      });

      memory.auto = [...qualifiers.round32.direct];
    }

    return {
      format: { teams: format },
      groups: groupStandings,
      qualifiers,
      placeMap,
      memory,
      drawingLots: { needed: false, groupId: null, teams: [], winner: null }
    };
  }

  return {
    format: { teams: format },
    groups: groupStandings,
    qualifiers,
    placeMap,
    memory,
    drawingLots: { needed: false, groupId: null, teams: [], winner: null }
  };
}

/* ============================================================
   KNOCKOUT HELPERS
============================================================ */
function getMatchWinner(m) {
  if (m.score1 == null || m.score2 == null) return null;

  if (m.score1 > m.score2) return m.team1;
  if (m.score2 > m.score1) return m.team2;

  if (m.extraTime && m.extraTime.includes("-")) {
    const [et1, et2] = m.extraTime.split("-").map(n => parseInt(n, 10));
    if (et1 > et2) return m.team1;
    if (et2 > et1) return m.team2;
  }

  if (m.penalty && m.penalty.includes("-")) {
    const [p1, p2] = m.penalty.split("-").map(n => parseInt(n, 10));
    if (p1 > p2) return m.team1;
    if (p2 > p1) return m.team2;
  }

  return null;
}

/* ============================================================
   GROUP STAGE RENDER
============================================================ */
function renderGroupStage(worldcup, container) {
  const season = worldcup?.season?.groupstage;
  if (!season || !season.matches) return;

  const matches = season.matches;
  const groups = worldcup?.teams?.groups || [];
  const groupOrder = groups.map(g => g.id);

  const hasAnyScore = matches.some(
    m =>
      m.score1 != null &&
      m.score2 != null &&
      (m.score1 !== 0 || m.score2 != 0)
  );

  const engine = processWorldCupAuto(worldcup);

  const panel = document.createElement("div");
  panel.className = "groupstage-panel";
  panel.innerHTML = `<h2 class="round-title">${ROUND_LABELS.groupstage}</h2>`;
  container.appendChild(panel);

  groupOrder.forEach(groupId => {
    const group = groups.find(g => g.id == groupId);
    if (!group) return;

    const groupBox = document.createElement("div");
    groupBox.className = "group-box fullwidth";

    const header = document.createElement("div");
    header.className = "group-header";
    header.textContent = `Group ${group.id}`;
    groupBox.appendChild(header);

    const headerRow = document.createElement("div");
    headerRow.className = "match-row s1 match-header";
    headerRow.innerHTML = `
      <div class="header-home">HOME</div>
      <div class="header-score">SCORE</div>
      <div class="header-away">AWAY</div>
    `;
    groupBox.appendChild(headerRow);

    const groupTeamIds = new Set((group.teams || []).map(t => t.id));
    const groupMatches = matches.filter(
      m => groupTeamIds.has(m.team1) && groupTeamIds.has(m.team2)
    );

    groupMatches.forEach(m => {
      const homeName = findTeamName(worldcup, m.team1);
      const awayName = findTeamName(worldcup, m.team2);

      const row = document.createElement("div");
      row.className = "match-row s1 centered-row";

      row.innerHTML = `
        <div class="team-home">${homeName}</div>
        <div class="score-box">
          <span class="score-num">${m.score1 ?? ""}</span>
          <span class="score-line"></span>
          <span class="score-num">${m.score2 ?? ""}</span>
        </div>
        <div class="team-away">${awayName}</div>
      `;

      groupBox.appendChild(row);
    });

    const title = document.createElement("div");
    title.className = "standings-title";
    title.textContent = "Standings";
    groupBox.appendChild(title);

    const tableEl = document.createElement("table");
    tableEl.className = "group-table total";

    tableEl.innerHTML = `
      <tr>
        <th>Team</th>
        <th>P</th>
        <th>W</th>
        <th>D</th>
        <th>L</th>
        <th>GF</th>
        <th>GA</th>
        <th>GD</th>
        <th>PTS</th>
      </tr>
    `;

    if (!hasAnyScore) {
      (group.teams || []).forEach(t => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${t.name}</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
        `;
        tableEl.appendChild(tr);
      });
    } else {
      const standings = engine.groups.find(g => g.groupId == group.id);
      if (standings) {
        standings.table.forEach(row => {
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${row.name}</td>
            <td>${row.played}</td>
            <td>${row.wins}</td>
            <td>${row.draws}</td>
            <td>${row.losses}</td>
            <td>${row.goalsFor}</td>
            <td>${row.goalsAgainst}</td>
            <td>${row.goalDiff}</td>
            <td>${row.points}</td>
          `;
          tableEl.appendChild(tr);
        });
      }
    }

    // MOBILE: horizontal scroll wrapper for standings table
    const scrollWrap = document.createElement("div");
    scrollWrap.className = "table-scroll-wrap";
    scrollWrap.appendChild(tableEl);

    groupBox.appendChild(scrollWrap);

    // DRAWING LOTS (VIEW-ONLY, ONLY IF WINNER EXISTS)
    let dlData = null;
    if (Array.isArray(worldcup.drawingLotsData)) {
      dlData =
        worldcup.drawingLotsData.find(x => x.groupId === group.id) || null;
    } else if (
      worldcup.drawingLotsData &&
      worldcup.drawingLotsData.groupId === group.id
    ) {
      dlData = worldcup.drawingLotsData;
    }

    if (dlData && dlData.winner) {
      const box = document.createElement("div");
      box.className = "drawing-lots-box";
      box.innerHTML = `
        <div class="drawing-lots-result">
          <div class="title">Drawing of Lots Winner</div>
          <div class="group">Group ${group.id}, ${dlData.winner}</div>
        </div>
      `;
      groupBox.appendChild(box);
    }

    panel.appendChild(groupBox);
  });

  renderGroupStageQualificationBoxes(worldcup, engine, panel);
}

/* ============================================================
   QUALIFICATION BOXES
============================================================ */
function renderGroupStageQualificationBoxes(worldcup, engine, container) {
  const formatTeams = engine.format.teams;
  const qual = engine.qualifiers;

  const wrapper = document.createElement("div");
  wrapper.className = "qual-boxes";

  const matches = worldcup?.season?.groupstage?.matches || [];
  const hasAnyScore = matches.some(m => m.score1 != null && m.score2 != null);

  const getNameByPlace = place => {
    const teamId = engine.placeMap[place];
    return findTeamName(worldcup, teamId);
  };

  const sortedGroups = engine.groups.map(g => {
    const sorted = [...g.table].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
      if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
      return a.name.localeCompare(b.name);
    });
    return { groupId: g.groupId, table: sorted };
  });

  if (formatTeams === 24 || formatTeams === 48) {
    const boxAuto = document.createElement("div");
    boxAuto.className = "qual-box";
    boxAuto.innerHTML =
      "<h4>1st & 2nd (Auto)</h4>" +
      (formatTeams === 48
        ? qual.round32.direct.map(p => `<div>${getNameByPlace(p)}</div>`).join("")
        : qual.round16.direct.map(p => `<div>${getNameByPlace(p)}</div>`).join("")
      );

    const box3Pass = document.createElement("div");
    box3Pass.className = "qual-box";

    if (formatTeams === 24) {
      const ordered = engine.memory?.bestThirdsOrdered || qual.round16.thirds || [];
      box3Pass.innerHTML =
        "<h4>3rd Qualified</h4>" +
        ordered.map(p => `<div>${getNameByPlace(p)}</div>`).join("");
    } else {
      box3Pass.innerHTML =
        "<h4>3rd Qualified</h4>" +
        qual.round32.thirds.map(p => `<div>${getNameByPlace(p)}</div>`).join("");
    }

    const boxElim = document.createElement("div");
    boxElim.className = "qual-box";

    if (!hasAnyScore) {
      boxElim.innerHTML = "<h4>Eliminated</h4>";
    } else {
      const eliminated = sortedGroups
        .flatMap(g => g.table)
        .filter(r =>
          !(formatTeams === 48
            ? qual.round32.direct.includes(r.place) ||
              qual.round32.thirds.includes(r.place)
            : qual.round16.direct.includes(r.place) ||
              qual.round16.thirds.includes(r.place)
          )
        )
        .map(r => `<div>${r.name}</div>`)
        .join("");

      boxElim.innerHTML = "<h4>Eliminated</h4>" + eliminated;
    }

    wrapper.appendChild(boxAuto);
    wrapper.appendChild(box3Pass);
    wrapper.appendChild(boxElim);
  } else {
    const boxTop = document.createElement("div");
    boxTop.className = "qual-box";
    boxTop.innerHTML =
      "<h4>Round of 16 (Advance)</h4>" +
      qual.round16.direct.map(p => `<div>${getNameByPlace(p)}</div>`).join("");

    const boxElim = document.createElement("div");
    boxElim.className = "qual-box";

    const eliminated = sortedGroups
      .flatMap(g => g.table)
      .filter(r => !qual.round16.direct.includes(r.place))
      .map(r => `<div>${r.name}</div>`)
      .join("");

    boxElim.innerHTML = "<h4>Eliminated</h4>" + eliminated;

    wrapper.appendChild(boxTop);
    wrapper.appendChild(boxElim);
  }

  container.appendChild(wrapper);
}

/* ============================================================
   KNOCKOUT RENDER
============================================================ */
function renderKnockoutRound(worldcup, roundKey, container) {
  const round = worldcup?.season?.[roundKey];
  if (!round || !round.matches) return;

  const panel = document.createElement("div");
  panel.className = "knockout-panel";
  panel.innerHTML = `<h2 class="round-title">${ROUND_LABELS[roundKey]}</h2>`;
  container.appendChild(panel);

  const header = document.createElement("div");
  header.className = "match-row s2plus match-header";
  header.innerHTML = `
    <div>Home Team</div>
    <div>Score</div>
    <div>Away Team</div>
    <div>ET Home</div>
    <div>ET Away</div>
    <div>PEN Home</div>
    <div>PEN Away</div>
  `;
  panel.appendChild(header);

  const winners = [], losers = [], extraTime = [], penalties = [], results = [];

  round.matches.forEach(m => {
    const row = document.createElement("div");
    row.className = "match-row s2plus";

    const t1Name = findTeamName(worldcup, m.team1);
    const t2Name = findTeamName(worldcup, m.team2);

    let etH = "", etA = "";
    if (m.extraTime && m.extraTime.includes("-")) {
      const [h, a] = m.extraTime.split("-");
      etH = h; etA = a;
    }

    let penH = "", penA = "";
    if (m.penalty && m.penalty.includes("-")) {
      const [h, a] = m.penalty.split("-");
      penH = h; penA = a;
    }

    row.innerHTML = `
      <span class="team-name">${t1Name}</span>
      <div class="score-box">
        <span>${m.score1 ?? ""}</span>
        <span class="score-line"></span>
        <span>${m.score2 ?? ""}</span>
      </div>
      <span class="team-name">${t2Name}</span>
      <span>${etH}</span>
      <span>${etA}</span>
      <span>${penH}</span>
      <span>${penA}</span>
    `;

    panel.appendChild(row);

    if (m.score1 != null && m.score2 != null) {
      let w = null, l = null;

      if (m.score1 > m.score2) {
        w = t1Name; l = t2Name;
      } else if (m.score2 > m.score1) {
        w = t2Name; l = t1Name;
      } else {
        if (m.extraTime && m.extraTime.includes("-")) {
          const [a, b] = m.extraTime.split("-").map(Number);
          if (a > b) { w = t1Name; l = t2Name; }
          else if (b > a) { w = t2Name; l = t1Name; }
        }
        if (!w && m.penalty && m.penalty.includes("-")) {
          const [a, b] = m.penalty.split("-").map(Number);
          if (a > b) { w = t1Name; l = t2Name; }
          else if (b > a) { w = t2Name; l = t1Name; }
        }
      }

      if (w && l) {
        winners.push(w);
        losers.push(l);
      }

      const label = `${t1Name} ${m.score1}-${m.score2} ${t2Name}`;
      results.push(label);

      if (m.extraTime) extraTime.push(`${label} | ET: ${m.extraTime}`);
      if (m.penalty) penalties.push(`${label} | PEN: ${m.penalty}`);
    }
  });

  const winnersLabel =
    roundKey === "final"
      ? "WINNER"
      : roundKey === "thirdplace"
      ? "Third Place"
      : "WINNERS";

  let loserLabel = null;
  if (roundKey === "final") {
    loserLabel = "Runner-Up";
  } else if (roundKey === "thirdplace") {
    loserLabel = null;
  } else {
    loserLabel = "Eliminated";
  }

  const summary = document.createElement("div");
  summary.className = "knockout-summary";

  summary.innerHTML = `
    <h3>Match Reports / Results</h3>
    <div class="summary-block">
      <h4>${winnersLabel}</h4>
      ${winners.map(t => `<div>${t}</div>`).join("")}
    </div>
  `;

  if (loserLabel) {
    summary.innerHTML += `
      <div class="summary-block">
        <h4>${loserLabel}</h4>
        ${losers.map(t => `<div>${t}</div>`).join("")}
      </div>
    `;
  }

  summary.innerHTML += `
    <div class="summary-block">
      <h4>EXTRA TIME</h4>
      ${extraTime.length ? extraTime.map(x => `<div>${x}</div>`).join("") : "<div>None</div>"}
    </div>
    <div class="summary-block">
      <h4>PENALTIES</h4>
      ${penalties.length ? penalties.map(x => `<div>${x}</div>`).join("") : "<div>None</div>"}
    </div>
    <div class="summary-block">
      <h4>MATCH RESULTS</h4>
      ${results.map(x => `<div>${x}</div>`).join("")}
    </div>
  `;

  if (roundKey === "final" && winners.length) {
    const champBlock = document.createElement("div");
    champBlock.className = "summary-block champion-block";
    champBlock.innerHTML = `
      <h4 class="champion-title">Champion</h4>
      <div class="champion-name">${winners[0]}</div>
    `;
    summary.appendChild(champBlock);
  }

  panel.appendChild(summary);
}

/* ============================================================
   FINAL PANEL
============================================================ */
function renderFinalPanel(worldcup, container) {
  const final = worldcup?.season?.final;
  if (!final || !final.matches || !final.matches[0]) return;

  const m = final.matches[0];
  const t1 = findTeamName(worldcup, m.team1);
  const t2 = findTeamName(worldcup, m.team2);

  const championId = getMatchWinner(m);
  const championName = championId ? findTeamName(worldcup, championId) : "";

  const panel = document.createElement("div");
  panel.className = "final-panel";
  panel.innerHTML = `<h2 class="round-title">${ROUND_LABELS.final}</h2>`;
  container.appendChild(panel);

  /* ------------------------------------------------------------
     MATCH TABLE HEADER
  ------------------------------------------------------------ */
  const header = document.createElement("div");
  header.className = "match-row s2plus match-header";
  header.innerHTML = `
    <div>Home Team</div>
    <div>Score</div>
    <div>Away Team</div>
    <div>ET Home</div>
    <div>ET Away</div>
    <div>PEN Home</div>
    <div>PEN Away</div>
  `;
  panel.appendChild(header);

  /* ------------------------------------------------------------
     MATCH ROW
  ------------------------------------------------------------ */
  const row = document.createElement("div");
  row.className = "match-row s2plus";

  let etH = "", etA = "";
  if (m.extraTime && m.extraTime.includes("-")) {
    const p = m.extraTime.split("-");
    etH = p[0];
    etA = p[1];
  }

  let penH = "", penA = "";
  if (m.penalty && m.penalty.includes("-")) {
    const p = m.penalty.split("-");
    penH = p[0];
    penA = p[1];
  }

  row.innerHTML = `
    <span class="team-name">${t1}</span>
    <div class="score-box">
  <span class="score-num">${m.score1 ?? ""}</span>
  <span class="score-line"></span>
  <span class="score-num">${m.score2 ?? ""}</span>
  </div>
    <span class="team-name">${t2}</span>
    <span>${etH}</span>
    <span>${etA}</span>
    <span>${penH}</span>
    <span>${penA}</span>
  `;
  panel.appendChild(row);

  /* ------------------------------------------------------------
     MATCH REPORTS / RESULTS PANEL
  ------------------------------------------------------------ */
  const summary = document.createElement("div");
  summary.className = "knockout-summary";
  summary.innerHTML = `
    <h3>Match Reports / Results</h3>

    <div class="summary-block">
      <h4>WINNER</h4>
      <div>${championName}</div>
    </div>

    <div class="summary-block">
      <h4>RUNNER-UP</h4>
      <div>${championName === t1 ? t2 : t1}</div>
    </div>

    <div class="summary-block">
      <h4>EXTRA TIME</h4>
      <div>${m.extraTime ? m.extraTime : "None"}</div>
    </div>

    <div class="summary-block">
      <h4>PENALTIES</h4>
      <div>${m.penalty ? m.penalty : "None"}</div>
    </div>

    <div class="summary-block">
      <h4>MATCH RESULTS</h4>
      <div>${t1} ${m.score1}-${m.score2} ${t2}</div>
    </div>
  `;
  panel.appendChild(summary);

  /* ------------------------------------------------------------
     CHAMPION BOX (BOTTOM, OUTSIDE REPORT PANEL)
  ------------------------------------------------------------ */
  const champBlock = document.createElement("div");
  champBlock.className = "champion-label";
  champBlock.innerHTML = `
    <span class="champion-title">CHAMPION</span>
    <span class="champion-name">${championName}</span>
  `;
  panel.appendChild(champBlock);
}

/* ============================================================
   FINISHED VIEW — TABS (MOBILE-FRIENDLY)
============================================================ */
function renderFinishedWorldCupTabs(worldcup) {
  const root = $("finishedView");
  if (!root) return;

  const wc = currentWorldCup;
  ROUND_KEYS = getRoundKeysForFormat(wc.format);

  root.innerHTML = "";

  const tabs = document.createElement("div");
  tabs.id = "finishedSeasonTabs";

  const content = document.createElement("div");
  content.id = "finishedSeasonContent";

  ROUND_KEYS.forEach(key => {
    const tab = document.createElement("div");
    tab.className =
      "season-tab" + (finishedCurrentRound === key ? " active" : "");
    tab.textContent = ROUND_LABELS[key];

    tab.onclick = () => {
      finishedCurrentRound = key;

      Array.from(tabs.children).forEach(t => {
        t.classList.toggle(
          "active",
          t.textContent === ROUND_LABELS[finishedCurrentRound]
        );
      });

      content.innerHTML = "";

      if (finishedCurrentRound === "groupstage") {
        renderGroupStage(wc, content);
      } else if (finishedCurrentRound === "final") {
        renderFinalPanel(wc, content);
      } else {
        renderKnockoutRound(wc, finishedCurrentRound, content);
      }
    };

    tabs.appendChild(tab);
  });

  root.appendChild(tabs);
  root.appendChild(content);

  if (finishedCurrentRound === "groupstage") {
    renderGroupStage(wc, content);
  } else if (finishedCurrentRound === "final") {
    renderFinalPanel(wc, content);
  } else {
    renderKnockoutRound(wc, finishedCurrentRound, content);
  }
}
/* ============================================================
   WORLD CUP LIST + YEAR DROPDOWN
============================================================ */
function loadWorldCupDropdown() {
  fetch("worldcups/worldcups.json")
    .then(res => res.json())
    .then(json => {
      worldCupsList = json.tournaments || json.worldcup || [];

      const dd = $("worldcupDropdown");
      if (!dd) return;

      // Desktop-style default
      dd.innerHTML = `<option value="">World Cup</option>`;

      // Populate years
      worldCupsList.forEach((wc, idx) => {
        const opt = document.createElement("option");
        opt.value = wc.year;
        opt.textContent = wc.year;
        opt.dataset.index = idx;
        dd.appendChild(opt);
      });

      // No auto-select, no auto-load
      currentIndex = -1;
    })
    .catch(err => console.error("Failed to load worldcups.json", err));
}

function onWorldCupSelect() {
  const dd = $("worldcupDropdown");
  if (!dd) return;

  const year = dd.value;
  if (!year) return;

  const idx = worldCupsList.findIndex(w => String(w.year) === String(year));
  if (idx === -1) return;

  currentIndex = idx;
  const wc = worldCupsList[idx];
  loadWorldCupData(wc);
}

/* ============================================================
   LOAD WORLD CUP
============================================================ */
function loadWorldCupData(wc) {
  const paths = wc.paths || {};
  const teamsPath = paths.teams;
  const seasonPaths = paths.season || paths.rounds || {};

  if (!teamsPath || !seasonPaths.groupstage) {
    console.error("Invalid paths in worldcups.json for year", wc.year);
    return;
  }

  const safeFetchJSON = url =>
    fetch(url)
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);

  const fetches = [
    safeFetchJSON(teamsPath),
    safeFetchJSON(seasonPaths.groupstage),

    seasonPaths.drawinglots
      ? safeFetchJSON(seasonPaths.drawinglots)
      : Promise.resolve(null),

    seasonPaths.round32 ? safeFetchJSON(seasonPaths.round32) : Promise.resolve(null),
    safeFetchJSON(seasonPaths.round16),
    safeFetchJSON(seasonPaths.quarterfinals),
    safeFetchJSON(seasonPaths.semifinals),
    safeFetchJSON(seasonPaths.thirdplace),
    safeFetchJSON(seasonPaths.final)
  ];

  Promise.all(fetches)
    .then(
      ([
        teamsJson,
        groupstage,
        drawinglots,
        round32,
        round16,
        quarterfinals,
        semifinals,
        thirdplace,
        final
      ]) => {
        const teamsData = teamsJson.teams || teamsJson;

        const worldcup = {
          year: wc.year,
          format: wc.format || detectWorldCupFormat({ teams: teamsData }),
          teams: teamsData,
          season: {
            groupstage,
            ...(round32 ? { round32 } : {}),
            round16,
            quarterfinals,
            semifinals,
            thirdplace,
            final
          },
          drawingLotsData: drawinglots || null
        };

        currentWorldCup = worldcup;
        finishedCurrentRound = "groupstage";
        renderFinishedWorldCupTabs(currentWorldCup);
      }
    )
    .catch(err => {
      console.error("Failed to load finished worldcup from paths:", err);
      alert("Failed to load World Cup data");
    });
}

/* ============================================================
   LOAD FINISHED WORLD CUP
============================================================ */
function loadWorldCupData(wc) {
  const paths = wc.paths || {};
  const teamsPath = paths.teams;
  const seasonPaths = paths.season || paths.rounds || {};

  if (!teamsPath || !seasonPaths.groupstage) {
    console.error("Invalid paths in worldcups.json for year", wc.year);
    return;
  }

  const safeFetchJSON = url =>
    fetch(url)
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);

  const fetches = [
    safeFetchJSON(teamsPath),
    safeFetchJSON(seasonPaths.groupstage),

    seasonPaths.drawinglots
      ? safeFetchJSON(seasonPaths.drawinglots)
      : Promise.resolve(null),

    seasonPaths.round32 ? safeFetchJSON(seasonPaths.round32) : Promise.resolve(null),
    safeFetchJSON(seasonPaths.round16),
    safeFetchJSON(seasonPaths.quarterfinals),
    safeFetchJSON(seasonPaths.semifinals),
    safeFetchJSON(seasonPaths.thirdplace),
    safeFetchJSON(seasonPaths.final)
  ];

  Promise.all(fetches)
    .then(
      ([
        teamsJson,
        groupstage,
        drawinglots,
        round32,
        round16,
        quarterfinals,
        semifinals,
        thirdplace,
        final
      ]) => {
        const teamsData = teamsJson.teams || teamsJson;

        const worldcup = {
          year: wc.year,
          format: wc.format || detectWorldCupFormat({ teams: teamsData }),
          teams: teamsData,
          season: {
            groupstage,
            ...(round32 ? { round32 } : {}),
            round16,
            quarterfinals,
            semifinals,
            thirdplace,
            final
          },
          drawingLotsData: drawinglots || null
        };

        currentWorldCup = worldcup;
        finishedCurrentRound = "groupstage";
        renderFinishedWorldCupTabs(currentWorldCup);
      }
    )
    .catch(err => {
      console.error("Failed to load finished worldcup from paths:", err);
      alert("Failed to load World Cup data");
    });
}

/* ============================================================
   BRACKET OVERLAY
============================================================ */
const bracketBtn = document.getElementById("btnBracketChart");
const bracketOverlay = document.getElementById("bracketOverlay");
const bracketChartView = document.getElementById("bracketChartView");
const bracketClose = document.getElementById("closeBracketOverlay");

/* -------------------------------
   TEAM ID → REAL NAME LOOKUP
--------------------------------*/
function buildTeamIdLookup(wc) {
  const lookup = {};
  if (!wc || !wc.teams || !wc.teams.groups) return lookup;

  wc.teams.groups.forEach(group => {
    (group.teams || []).forEach(team => {
      lookup[team.id] = team.name;
    });
  });

  return lookup;
}

function getTeamName(idOrName, nameMap) {
  return nameMap[idOrName] || idOrName || "Unknown";
}

function renderBracketGroups(groupstage, nameMap) {
  if (!groupstage || !groupstage.matches) return "";
  const groups = {};

  groupstage.matches.forEach(m => {
    const gId = m.groupId || "X";
    if (!groups[gId]) groups[gId] = [];
    groups[gId].push(m);
  });

  return Object.keys(groups)
    .sort()
    .map(gId => {
      const ms = groups[gId];
      const items = ms
        .map(m => {
          const h = getTeamName(m.team1, nameMap);
          const a = getTeamName(m.team2, nameMap);
          const s1 = m.score1 ?? "";
          const s2 = m.score2 ?? "";
          return `
            <div class="bracket-match">
              <div class="team-line">
                <span class="team-name">${h}</span>
                <span class="team-score">${s1}</span>
              </div>
              <div class="team-line">
                <span class="team-name">${a}</span>
                <span class="team-score">${s2}</span>
              </div>
            </div>
          `;
        })
        .join("");

      return `
        <div class="bracket-group">
          <h4>Group ${gId}</h4>
          ${items}
        </div>
      `;
    })
    .join("");
}

function renderBracketRound(round, nameMap) {
  if (!round || !round.matches) return "";
  return round.matches
    .map(m => {
      const h = getTeamName(m.team1, nameMap);
      const a = getTeamName(m.team2, nameMap);
      const s1 = m.score1 ?? "";
      const s2 = m.score2 ?? "";
      return `
        <div class="bracket-match">
          <div class="team-line">
            <span class="team-name">${h}</span>
            <span class="team-score">${s1}</span>
          </div>
          <div class="team-line">
            <span class="team-name">${a}</span>
            <span class="team-score">${s2}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderBracketChart() {
  const wc = currentWorldCup;
  if (!wc) return;

  const nameMap = buildTeamIdLookup(wc);

  const {
    groupstage,
    round32,
    round16,
    quarterfinals,
    semifinals,
    thirdplace,
    final
  } = wc.season;

  overlayMode = "bracket";
  bracketChartView.style.animation = "";
  bracketChartView.innerHTML = `
    <div class="bracket-chart">
      <h2 class="bracket-title">${wc.year} World Cup Bracket Chart</h2>

      <div class="bracket-grid">

        <div class="round" data-round="groupstage">
          <h3 class="round-header">Group Stage</h3>
          ${renderBracketGroups(groupstage, nameMap)}
        </div>

        ${round32 ? `
        <div class="round" data-round="round32">
          <h3 class="round-header">Round of 32</h3>
          ${renderBracketRound(round32, nameMap)}
        </div>
        ` : ""}

        <div class="round" data-round="round16">
          <h3 class="round-header">Round of 16</h3>
          ${renderBracketRound(round16, nameMap)}
        </div>

        <div class="round" data-round="quarterfinals">
          <h3 class="round-header">Quarter-finals</h3>
          ${renderBracketRound(quarterfinals, nameMap)}
        </div>

        <div class="round" data-round="semifinals">
          <h3 class="round-header">Semi-finals</h3>
          ${renderBracketRound(semifinals, nameMap)}
        </div>

        <div class="round" data-round="thirdplace">
          <h3 class="round-header">Third Place</h3>
          ${renderBracketRound(thirdplace, nameMap)}
        </div>

        <div class="round" data-round="final">
          <h3 class="round-header">Final</h3>
          ${renderBracketRound(final, nameMap)}
        </div>

      </div>
    </div>
  `;

  // title click -> groupstage report
  const titleEl = bracketChartView.querySelector(".bracket-title");
  if (titleEl) {
    titleEl.style.cursor = "pointer";
    titleEl.onclick = () => openReportOverlay("groupstage");
  }

  // round header clicks -> round reports
  bracketChartView.querySelectorAll(".round-header").forEach(header => {
    const roundKey = header.parentElement.dataset.round;
    header.style.cursor = "pointer";
    header.onclick = () => openReportOverlay(roundKey);
  });
}

function openReportOverlay(roundKey) {
  if (!currentWorldCup) return;
  const wc = currentWorldCup;

  overlayMode = "report";
  bracketChartView.innerHTML = "";
  bracketChartView.style.animation = "slideInFromRight 0.35s ease";

  if (roundKey === "groupstage") {
    renderGroupStage(wc, bracketChartView);
  } else if (roundKey === "final") {
    renderFinalPanel(wc, bracketChartView);
  } else {
    renderKnockoutRound(wc, roundKey, bracketChartView);
  }
}

/* ============================================================
   INIT (MOBILE VIEWER)
============================================================ */
document.addEventListener("DOMContentLoaded", () => {
  loadWorldCupDropdown();

  const dd = $("worldcupDropdown");
  if (dd) dd.addEventListener("change", onWorldCupSelect);

  const btnPrev = $("btnPrevYear");
  if (btnPrev) btnPrev.addEventListener("click", goPrevYear);

  const btnNext = $("btnNextYear");
  if (btnNext) btnNext.addEventListener("click", goNextYear);

  if (bracketBtn) {
    bracketBtn.addEventListener("click", () => {
      renderBracketChart();
      bracketOverlay.style.display = "flex";
    });
  }

  if (bracketClose) {
    bracketClose.addEventListener("click", () => {
      if (overlayMode === "report") {
        // back to bracket overlay, not main page
        renderBracketChart();
        overlayMode = "bracket";
        bracketChartView.style.animation = "slideInFromLeft 0.35s ease";
      } else {
        // close overlay completely
        bracketOverlay.style.display = "none";
        bracketChartView.innerHTML = "";
        bracketChartView.style.animation = "";
      }
    });
  }
});
