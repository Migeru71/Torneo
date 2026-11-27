(function () {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const MAX_POR_EQUIPO = Number(CONFIG.MAX_POR_EQUIPO) || 5;
  const SESSION_KEY = 'torneo_inv_token';

  const state = {
    supabase: null,
    inviteToken: '',
    registroAbierto: true,
    tablero: {
      equipos: [],
      solitarios: [],
      clasificatoria: {
        orden: [],
        slots: [],
        resultados: {},
      },
      resumen: {
        total_participantes: 0,
        total_equipos: 0,
        equipos_completos: 0,
        equipos_incompletos: 0,
        total_solitarios: 0,
        max_por_equipo: MAX_POR_EQUIPO,
      },
    },
    esAdminBracket: false,
    bracketPollTimer: null,
    activeTab: 'registro',
    boardFilter: 'todos',
    boardSearch: '',
    modalContext: {
      equipoDestinoId: null,
    },
  };

  // =========================================================================
  // Utilidades
  // =========================================================================

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeDigits(value) {
    return String(value || '').replace(/\D/g, '');
  }

  function setAlert(el, message, type) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'alert-box';
      return;
    }
    el.hidden = false;
    el.className = `alert-box ${type === 'success' ? 'alert-success' : 'alert-error'}`;
    el.textContent = message;
  }

  function showToast(message, type = 'info') {
    const container = $('toast-container');
    if (!container || !message) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    window.setTimeout(() => {
      toast.remove();
    }, 4500);
  }

  async function setButtonBusy(btn, busy, busyLabel) {
    if (!btn) return;
    if (busy) {
      btn.dataset.origText = btn.textContent;
      btn.disabled = true;
      if (busyLabel) btn.textContent = busyLabel;
    } else {
      btn.disabled = false;
      if (btn.dataset.origText) {
        btn.textContent = btn.dataset.origText;
        delete btn.dataset.origText;
      }
    }
  }

  function getCompatibleOriginTeams(targetTeam) {
    if (!targetTeam || targetTeam.esta_completo) return [];
    return state.tablero.equipos.filter(
      (eq) =>
        eq.id !== targetTeam.id &&
        eq.total_integrantes > 0 &&
        eq.total_integrantes <= targetTeam.total_integrantes &&
        eq.total_integrantes + targetTeam.total_integrantes <= MAX_POR_EQUIPO
    );
  }

  function showLockedGate(message, showHelp = true) {
    $('app-shell').hidden = true;
    $('invite-gate').hidden = false;
    $('gate-message').textContent =
      message || 'Acceso privado — Necesitas el enlace oficial de invitación.';
    $('gate-submessage').hidden = !showHelp;
  }

  function unlockAppShell() {
    $('invite-gate').hidden = true;
    $('app-shell').hidden = false;
  }

  // =========================================================================
  // Navegación por pestañas y modales
  // =========================================================================

  function switchTab(tabName) {
    state.activeTab = tabName;

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      const isMatch = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });

    document.querySelectorAll('.tab-panel').forEach((panel) => {
      const isMatch = panel.id === `panel-${tabName}`;
      panel.hidden = !isMatch;
      panel.classList.toggle('active', isMatch);
    });
  }

  function openModal(modalId) {
    const el = $(modalId);
    if (!el) return;
    el.hidden = false;
    const firstInput = el.querySelector('select, input, textarea');
    if (firstInput) firstInput.focus();
  }

  function closeModal(modalId) {
    const el = $(modalId);
    if (!el) return;
    el.hidden = true;
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => {
      m.hidden = true;
    });
  }

  // =========================================================================
  // Tablero público (solo nicknames y nombres de equipos)
  // =========================================================================

  function updateRegistroEstadoUI() {
    const abierto = Boolean(state.registroAbierto);
    $('reg-cerrado-banner').hidden = abierto;
    const form = $('form-registro');
    form.querySelectorAll('input, select, button').forEach((el) => {
      el.disabled = !abierto;
    });
  }

  async function cargarTableroPublico(showSpinnerToast = false) {
    if (!state.supabase || !state.inviteToken) return false;

    try {
      const { data, error } = await state.supabase.rpc('obtener_tablero_publico', {
        p_invite_token: state.inviteToken,
      });
      if (error) throw error;

      if (!data?.ok) {
        try {
          window.sessionStorage.removeItem(SESSION_KEY);
        } catch (_) {}
        showLockedGate(data?.error || 'Enlace de invitación inválido o desactivado.', true);
        return false;
      }

      try {
        window.sessionStorage.setItem(SESSION_KEY, state.inviteToken);
      } catch (_) {}

      state.registroAbierto = data.registro_abierto !== false;
      state.tablero = {
        equipos: Array.isArray(data.equipos) ? data.equipos : [],
        solitarios: Array.isArray(data.solitarios) ? data.solitarios : [],
        clasificatoria: {
          orden: Array.isArray(data.clasificatoria?.orden) ? data.clasificatoria.orden : [],
          slots: Array.isArray(data.clasificatoria?.slots) ? data.clasificatoria.slots : [],
          resultados:
            data.clasificatoria?.resultados && typeof data.clasificatoria.resultados === 'object'
              ? data.clasificatoria.resultados
              : {},
        },
        resumen: data.resumen || {
          total_participantes: 0,
          total_equipos: 0,
          equipos_completos: 0,
          equipos_incompletos: 0,
          total_solitarios: 0,
          max_por_equipo: MAX_POR_EQUIPO,
        },
      };

      unlockAppShell();
      updateRegistroEstadoUI();
      renderResumenStats();
      populateRegistroEquipoSelect();
      renderTableroPublico();
      renderClasificatoriaPublica();

      if (showSpinnerToast) {
        showToast('Tablero actualizado.', 'info');
      }
      return true;
    } catch (err) {
      console.error('Error cargando tablero:', err);
      if ($('app-shell').hidden) {
        showLockedGate('No se pudo validar el enlace de invitación. Intenta de nuevo.', true);
      } else {
        showToast('No se pudo actualizar el tablero.', 'error');
      }
      return false;
    }
  }

  function renderResumenStats() {
    const r = state.tablero.resumen || {};
    $('stat-participantes').textContent = r.total_participantes ?? 0;
    $('stat-completos').textContent = r.equipos_completos ?? 0;
    $('stat-incompletos').textContent = r.equipos_incompletos ?? 0;
    $('stat-solitarios').textContent = r.total_solitarios ?? 0;
  }

  function populateRegistroEquipoSelect() {
    const select = $('reg-equipo-select');
    const hint = $('reg-equipo-vacio-hint');
    if (!select) return;

    const currentVal = select.value;
    const disponibles = state.tablero.equipos.filter((eq) => !eq.esta_completo);

    select.innerHTML = '<option value="">-- Selecciona un equipo disponible --</option>';
    disponibles.forEach((eq) => {
      const opt = document.createElement('option');
      opt.value = eq.id;
      opt.textContent = `${eq.nombre} (${eq.total_integrantes}/${MAX_POR_EQUIPO} — ${eq.cupos_disponibles} cupo${eq.cupos_disponibles === 1 ? '' : 's'})`;
      select.appendChild(opt);
    });

    if (currentVal && disponibles.some((eq) => eq.id === currentVal)) {
      select.value = currentVal;
    }

    const modoActual = document.querySelector('input[name="reg-modo"]:checked')?.value;
    if (hint) {
      hint.hidden = !(modoActual === 'unirse_equipo' && disponibles.length === 0);
    }
  }

  function buildSquadCardHtml(eq) {
    const isComplete = Boolean(eq.esta_completo);
    const pipsHtml = Array.from({ length: MAX_POR_EQUIPO }, (_, i) => {
      const filled = i < eq.total_integrantes;
      const cls = filled
        ? isComplete
          ? 'slot-pip slot-pip-complete'
          : 'slot-pip slot-pip-filled'
        : 'slot-pip';
      return `<span class="${cls}"></span>`;
    }).join('');

    const membersHtml = (eq.integrantes || [])
      .map((m, idx) => {
        const isLeader = m.es_lider !== undefined ? Boolean(m.es_lider) : idx === 0;
        return `
        <li class="member-item ${isLeader ? 'member-item-leader' : ''}">
          <span class="member-name">${escapeHtml(m.nickname)}</span>
          <span class="member-tags">
            ${isLeader ? '<span class="leader-tag" title="Líder de equipo">&#9733; LÍDER</span>' : ''}
            <span class="nick-tag">P${idx + 1}</span>
          </span>
        </li>`;
      })
      .join('');

    let actionsHtml = '';
    if (!isComplete) {
      const compatibles = getCompatibleOriginTeams(eq);
      const mergeBtn =
        compatibles.length > 0
          ? `<button type="button" class="btn btn-outline btn-sm" data-action="solicitar-fusion" data-equipo-id="${escapeHtml(eq.id)}">
               Unir mi equipo aquí
             </button>`
          : '';

      actionsHtml = `
        <div class="squad-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="solicitar-unirse" data-equipo-id="${escapeHtml(eq.id)}">
            Solicitar unirme
          </button>
          ${mergeBtn}
        </div>`;
    }

    return `
      <article class="squad-card ${isComplete ? 'squad-card-complete' : 'squad-card-incomplete'}">
        <div class="squad-card-head">
          <h3 class="squad-name">${escapeHtml(eq.nombre)}</h3>
          <span class="badge ${isComplete ? 'badge-green' : 'badge-amber'}">
            ${isComplete ? `COMPLETO ${eq.total_integrantes}/${MAX_POR_EQUIPO}` : `${eq.total_integrantes}/${MAX_POR_EQUIPO} JUGADORES`}
          </span>
        </div>
        <div class="slot-meter" aria-label="Cupo ${eq.total_integrantes} de ${MAX_POR_EQUIPO}">${pipsHtml}</div>
        <ul class="member-list">${membersHtml || '<li class="member-item">Sin integrantes</li>'}</ul>
        ${actionsHtml}
      </article>`;
  }

  function renderTableroPublico() {
    const container = $('tablero-contenido');
    if (!container) return;

    const query = state.boardSearch.trim().toLowerCase();
    const filter = state.boardFilter;

    const matchesTeam = (eq) => {
      if (!query) return true;
      if (eq.nombre.toLowerCase().includes(query)) return true;
      return (eq.integrantes || []).some((m) =>
        (m.nickname || '').toLowerCase().includes(query)
      );
    };

    const matchesSolo = (p) => {
      if (!query) return true;
      return (p.nickname || '').toLowerCase().includes(query);
    };

    const incompletos = state.tablero.equipos.filter((eq) => !eq.esta_completo && matchesTeam(eq));
    const completos = state.tablero.equipos.filter((eq) => eq.esta_completo && matchesTeam(eq));
    const solitarios = state.tablero.solitarios.filter(matchesSolo);

    const blocks = [];

    if (filter === 'todos' || filter === 'incompletos') {
      const cards =
        incompletos.length > 0
          ? `<div class="cards-grid">${incompletos.map(buildSquadCardHtml).join('')}</div>`
          : `<div class="empty-state">${query ? 'No hay equipos incompletos que coincidan con tu búsqueda.' : 'No hay equipos incompletos en este momento.'}</div>`;

      blocks.push(`
        <section class="board-section">
          <div class="board-section-head">
            <h3 class="board-section-title">Equipos Incompletos</h3>
            <span class="badge badge-amber">${incompletos.length}</span>
          </div>
          ${cards}
        </section>`);
    }

    if (filter === 'todos' || filter === 'completos') {
      const cards =
        completos.length > 0
          ? `<div class="cards-grid">${completos.map(buildSquadCardHtml).join('')}</div>`
          : `<div class="empty-state">${query ? 'No hay equipos completos que coincidan con tu búsqueda.' : 'Aún no hay equipos completos (5/5).'}</div>`;

      blocks.push(`
        <section class="board-section">
          <div class="board-section-head">
            <h3 class="board-section-title">Equipos Completos (5/${MAX_POR_EQUIPO})</h3>
            <span class="badge badge-green">${completos.length}</span>
          </div>
          ${cards}
        </section>`);
    }

    if (filter === 'todos' || filter === 'solitarios') {
      const solosHtml =
        solitarios.length > 0
          ? `<div class="solo-grid">
               ${solitarios
                 .map(
                   (p) => `
                   <div class="solo-card">
                     <span class="member-name">${escapeHtml(p.nickname)}</span>
                     <span class="badge badge-cyan">Solitario</span>
                   </div>`
                 )
                 .join('')}
             </div>`
          : `<div class="empty-state">${query ? 'No hay participantes solitarios que coincidan con tu búsqueda.' : 'No hay participantes solitarios disponibles.'}</div>`;

      const soloCrearBtn =
        solitarios.length > 0
          ? `<button type="button" class="btn btn-outline btn-sm" data-action="abrir-crear-equipo">+ Crear equipo</button>`
          : '';

      blocks.push(`
        <section class="board-section">
          <div class="board-section-head">
            <div class="board-section-title-group">
              <h3 class="board-section-title">Participantes Solitarios</h3>
              <span class="badge badge-cyan">${solitarios.length}</span>
            </div>
            ${soloCrearBtn}
          </div>
          ${solosHtml}
        </section>`);
    }

    container.innerHTML = blocks.join('');
  }

  // =========================================================================
  // Clasificatoria (Llave de eliminación directa + Modo Admin)
  // =========================================================================

  function generateSeedOrder(size) {
    let seeds = [1, 2];
    while (seeds.length < size) {
      const next = [];
      const sum = seeds.length * 2 + 1;
      for (const s of seeds) {
        next.push(s, sum - s);
      }
      seeds = next;
    }
    return seeds;
  }

  function resolveOrderedTeams(equipos, clasificatoria) {
    const mapById = new Map((equipos || []).map((eq) => [eq.id, eq]));
    const ordered = [];
    const seen = new Set();

    const ordenIds = Array.isArray(clasificatoria?.orden) ? clasificatoria.orden : [];
    for (const id of ordenIds) {
      const eq = mapById.get(id);
      if (eq && !seen.has(id)) {
        seen.add(id);
        ordered.push(eq);
      }
    }

    const remaining = (equipos || [])
      .filter((eq) => !seen.has(eq.id))
      .slice()
      .sort((a, b) => {
        const ta = a.creado_en ? String(a.creado_en) : '';
        const tb = b.creado_en ? String(b.creado_en) : '';
        if (ta !== tb) return ta.localeCompare(tb);
        return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
      });

    for (const eq of remaining) {
      ordered.push(eq);
    }

    return ordered.map((eq, idx) => ({
      id: eq.id,
      nombre: eq.nombre,
      total_integrantes: eq.total_integrantes ?? 0,
      seed: idx + 1,
    }));
  }

  function getRoundLabel(roundNum, totalRounds) {
    const remaining = totalRounds - roundNum;
    if (remaining === 0) return 'Gran Final';
    if (remaining === 1) return 'Semifinales';
    if (remaining === 2) return 'Cuartos de Final';
    if (remaining === 3) return 'Preliminar';
    return `Ronda ${roundNum}`;
  }

  function buildBracketModel(equipos, clasificatoria) {
    const seededTeams = resolveOrderedTeams(equipos, clasificatoria);
    const totalTeams = seededTeams.length;
    if (totalTeams < 2) {
      return { empty: true, totalTeams, totalRounds: 0, rounds: [], champion: null };
    }

    const teamById = new Map(seededTeams.map((t) => [t.id, t]));
    const rawSlots = Array.isArray(clasificatoria?.slots) ? clasificatoria.slots : [];
    const nonNullIds = rawSlots.filter((id) => Boolean(id));
    const hasCustomSlots =
      rawSlots.length >= 2 &&
      (rawSlots.length & (rawSlots.length - 1)) === 0 &&
      nonNullIds.length === totalTeams &&
      new Set(nonNullIds).size === totalTeams &&
      nonNullIds.every((id) => teamById.has(id));

    const totalRounds = hasCustomSlots
      ? Math.round(Math.log2(rawSlots.length))
      : Math.ceil(Math.log2(totalTeams));
    const bracketSize = hasCustomSlots ? rawSlots.length : Math.pow(2, totalRounds);
    const resultados =
      clasificatoria?.resultados && typeof clasificatoria.resultados === 'object'
        ? clasificatoria.resultados
        : {};

    const rounds = [];
    let currentInputs = hasCustomSlots
      ? rawSlots.map((id) => {
          const team = id ? teamById.get(id) : null;
          return team ? { team, isEmpty: false, fromBye: false } : { team: null, isEmpty: true, fromBye: false };
        })
      : generateSeedOrder(bracketSize).map((seedNum) => {
          const team = seedNum <= totalTeams ? seededTeams[seedNum - 1] : null;
          return team ? { team, isEmpty: false, fromBye: false } : { team: null, isEmpty: true, fromBye: false };
        });

    for (let r = 1; r <= totalRounds; r++) {
      const matchCount = currentInputs.length / 2;
      const roundMatches = [];
      const nextInputs = [];

      for (let m = 0; m < matchCount; m++) {
        const key = `r${r}_m${m}`;
        const slotTop = currentInputs[m * 2] || { team: null, isEmpty: false, fromBye: false };
        const slotBot = currentInputs[m * 2 + 1] || { team: null, isEmpty: false, fromBye: false };

        if (slotTop.isEmpty && slotBot.isEmpty) {
          nextInputs.push({ team: null, isEmpty: true, fromBye: false });
          roundMatches.push({
            key,
            round: r,
            index: m,
            isBye: true,
            top: null,
            bot: null,
            winnerId: null,
            loserId: null,
          });
          continue;
        }

        if (slotTop.isEmpty || slotBot.isEmpty) {
          const active = slotTop.isEmpty ? slotBot : slotTop;
          const activeTeam = active?.team || null;
          nextInputs.push({ team: activeTeam, isEmpty: false, fromBye: true });
          roundMatches.push({
            key,
            round: r,
            index: m,
            isBye: true,
            top: slotTop,
            bot: slotBot,
            winnerId: activeTeam ? activeTeam.id : null,
            loserId: null,
          });
          continue;
        }

        const teamTop = slotTop?.team || null;
        const teamBot = slotBot?.team || null;
        const rec = resultados[key];
        let winnerTeam = null;
        let winnerId = null;
        let loserId = null;

        if (rec && teamTop && teamBot) {
          if (rec.ganador_id === teamTop.id && rec.perdedor_id === teamBot.id) {
            winnerTeam = teamTop;
            winnerId = teamTop.id;
            loserId = teamBot.id;
          } else if (rec.ganador_id === teamBot.id && rec.perdedor_id === teamTop.id) {
            winnerTeam = teamBot;
            winnerId = teamBot.id;
            loserId = teamTop.id;
          }
        }

        roundMatches.push({
          key,
          round: r,
          index: m,
          isBye: false,
          top: slotTop,
          bot: slotBot,
          winnerId,
          loserId,
        });

        nextInputs.push({ team: winnerTeam || null, isEmpty: false, fromBye: false });
      }

      rounds.push({
        round: r,
        label: getRoundLabel(r, totalRounds),
        matches: roundMatches,
      });
      currentInputs = nextInputs;
    }

    return {
      empty: false,
      totalTeams,
      bracketSize,
      totalRounds,
      rounds,
      champion: currentInputs[0]?.team || null,
    };
  }

  function renderBracketSlotHtml(match, slotObj, isWinner, isLoser, isAdmin) {
    const team = slotObj?.team || null;
    if (!team) {
      return `
        <div class="bracket-slot is-tbd">
          <div class="bracket-slot-main">
            <span class="bracket-team-name">Por definir</span>
          </div>
        </div>
      `;
    }

    const otherTeam = match.top?.team?.id === team.id ? match.bot?.team : match.top?.team;
    const cls = ['bracket-slot'];
    if (isWinner) cls.push('is-winner');
    if (isLoser) cls.push('is-loser');

    let rightHtml = '';
    if (isWinner) {
      rightHtml = '<span class="bracket-tag bracket-tag-win">Avanza</span>';
    } else if (isLoser) {
      rightHtml = '<span class="bracket-tag bracket-tag-lose">Eliminado</span>';
    } else if (isAdmin && otherTeam) {
      rightHtml = `<button type="button" class="btn-bracket-lose" data-bracket-action="marcar-perdedor" data-match-key="${escapeHtml(match.key)}" data-perdedor-id="${escapeHtml(team.id)}" data-ganador-id="${escapeHtml(otherTeam.id)}" title="Marcar que este equipo perdió y avanzar a su rival">Perdió</button>`;
    } else if (slotObj.fromBye) {
      rightHtml = '<span class="bracket-tag bracket-tag-bye">BYE</span>';
    }

    return `
      <div class="${cls.join(' ')}" title="${escapeHtml(team.nombre)} (#${team.seed})">
        <div class="bracket-slot-main">
          <span class="bracket-seed">#${team.seed}</span>
          <span class="bracket-team-name">${escapeHtml(team.nombre)}</span>
        </div>
        ${rightHtml}
      </div>
    `;
  }

  function renderBracketDiagram(equipos, clasificatoria, isAdmin) {
    const model = buildBracketModel(equipos, clasificatoria);
    if (model.empty) {
      return {
        model,
        html: '<div class="empty-state">Se necesitan al menos <strong>2 equipos</strong> registrados para dibujar la clasificatoria. En cuanto se inscriba otro equipo, la llave aparecerá automáticamente aquí.</div>',
      };
    }

    const CARD_W = isAdmin ? 252 : 220;
    const CARD_H = model.bracketSize >= 16 ? 44 : 48;
    const SLOT_STEP = model.bracketSize >= 16 ? 52 : 64;
    const COL_GAP = 56;
    const PAD_X = 20;
    const TOP_OFFSET = 52;
    const BOTTOM_PAD = 24;

    const totalCols = model.totalRounds + 1;
    const stageW = PAD_X * 2 + totalCols * CARD_W + (totalCols - 1) * COL_GAP;
    const stageH = TOP_OFFSET + model.bracketSize * SLOT_STEP + BOTTOM_PAD;

    const colX = (colIndex) => PAD_X + colIndex * (CARD_W + COL_GAP);
    const slotCenterY = (roundNum, slotIndex) =>
      TOP_OFFSET + (slotIndex + 0.5) * Math.pow(2, roundNum - 1) * SLOT_STEP;

    const headersHtml = [];
    const svgPaths = [];
    const nodesHtml = [];

    for (let c = 0; c < model.totalRounds; c++) {
      const roundObj = model.rounds[c];
      headersHtml.push(
        `<div class="bracket-col-header" style="left:${colX(c)}px;width:${CARD_W}px;">${escapeHtml(roundObj.label)}</div>`
      );
    }
    headersHtml.push(
      `<div class="bracket-col-header" style="left:${colX(model.totalRounds)}px;width:${CARD_W}px;">Campeón</div>`
    );

    for (const roundObj of model.rounds) {
      const r = roundObj.round;
      const c = r - 1;
      const xLeft = colX(c);
      const xStart = xLeft + CARD_W;
      const xNext = colX(c + 1);
      const xJoin = xStart + COL_GAP / 2;

      for (const match of roundObj.matches) {
        if (match.isBye) continue;

        const yTopCenter = slotCenterY(r, match.index * 2);
        const yBotCenter = slotCenterY(r, match.index * 2 + 1);
        const yMidCenter = (yTopCenter + yBotCenter) / 2;

        const topWin = Boolean(match.winnerId && match.top?.team?.id === match.winnerId);
        const topLose = Boolean(match.loserId && match.top?.team?.id === match.loserId);
        const botWin = Boolean(match.winnerId && match.bot?.team?.id === match.winnerId);
        const botLose = Boolean(match.loserId && match.bot?.team?.id === match.loserId);

        nodesHtml.push(
          `<div style="position:absolute;left:${xLeft}px;top:${yTopCenter - CARD_H / 2}px;width:${CARD_W}px;height:${CARD_H}px;display:flex;">${renderBracketSlotHtml(match, match.top, topWin, topLose, isAdmin).replace('class="bracket-slot', 'style="position:relative;width:100%;height:100%;" class="bracket-slot')}</div>`
        );
        nodesHtml.push(
          `<div style="position:absolute;left:${xLeft}px;top:${yBotCenter - CARD_H / 2}px;width:${CARD_W}px;height:${CARD_H}px;display:flex;">${renderBracketSlotHtml(match, match.bot, botWin, botLose, isAdmin).replace('class="bracket-slot', 'style="position:relative;width:100%;height:100%;" class="bracket-slot')}</div>`
        );

        svgPaths.push(
          `<path class="bracket-line${topWin ? ' is-decided' : ''}" d="M ${xStart} ${yTopCenter} H ${xJoin} V ${yMidCenter}" />`
        );
        svgPaths.push(
          `<path class="bracket-line${botWin ? ' is-decided' : ''}" d="M ${xStart} ${yBotCenter} H ${xJoin} V ${yMidCenter}" />`
        );
        svgPaths.push(
          `<path class="bracket-line${match.winnerId ? ' is-decided' : ''}" d="M ${xJoin} ${yMidCenter} H ${xNext}" />`
        );

        if (isAdmin && match.winnerId) {
          nodesHtml.push(
            `<button type="button" class="btn-bracket-undo" style="left:${xJoin - 13}px;top:${yMidCenter - 13}px;" data-bracket-action="deshacer-partido" data-match-key="${escapeHtml(match.key)}" title="Deshacer resultado de este cruce">↺</button>`
          );
        }
      }
    }

    const champColX = colX(model.totalRounds);
    const champCenterY = slotCenterY(model.totalRounds + 1, 0);
    const champTop = champCenterY - CARD_H / 2;
    const champ = model.champion;

    nodesHtml.push(
      `<div class="bracket-champion-caption" style="left:${champColX}px;top:${champTop - 22}px;width:${CARD_W}px;">Campeón del Torneo</div>`
    );

    if (champ) {
      nodesHtml.push(`
        <div class="bracket-slot bracket-champion-slot is-winner" style="left:${champColX}px;top:${champTop}px;width:${CARD_W}px;height:${CARD_H}px;">
          <div class="bracket-slot-main">
            <span class="bracket-seed">#${champ.seed}</span>
            <span class="bracket-team-name">${escapeHtml(champ.nombre)}</span>
          </div>
          <span class="bracket-tag bracket-tag-win">Campeón</span>
        </div>
      `);
    } else {
      nodesHtml.push(`
        <div class="bracket-slot bracket-champion-slot is-tbd" style="left:${champColX}px;top:${champTop}px;width:${CARD_W}px;height:${CARD_H}px;">
          <div class="bracket-slot-main">
            <span class="bracket-team-name">En espera de ganador</span>
          </div>
        </div>
      `);
    }

    return {
      model,
      html: `
        <div class="bracket-stage" style="width:${stageW}px;height:${stageH}px;">
          <svg class="bracket-svg" width="${stageW}" height="${stageH}" viewBox="0 0 ${stageW} ${stageH}" aria-hidden="true">
            ${svgPaths.join('')}
          </svg>
          ${headersHtml.join('')}
          ${nodesHtml.join('')}
        </div>
      `,
    };
  }

  function updateBracketAdminToolbarUI() {
    const isAdmin = state.esAdminBracket;
    const btnSortear = $('btn-pub-bracket-sortear');
    const btnReiniciar = $('btn-pub-bracket-reiniciar');
    const banner = $('bracket-admin-banner');
    const btnToggle = $('btn-bracket-admin-toggle');

    if (btnSortear) btnSortear.hidden = !isAdmin;
    if (btnReiniciar) btnReiniciar.hidden = !isAdmin;
    if (banner) banner.hidden = !isAdmin;
    if (btnToggle) {
      btnToggle.textContent = isAdmin ? 'Salir Modo Admin' : 'Modo Admin';
    }
  }

  function renderClasificatoriaPublica() {
    const container = $('bracket-public-container');
    const badgesEl = $('bracket-public-badges');
    if (!container) return;

    updateBracketAdminToolbarUI();

    const equipos = state.tablero.equipos || [];
    const clasif = state.tablero.clasificatoria || { orden: [], resultados: {} };
    const { model, html } = renderBracketDiagram(equipos, clasif, state.esAdminBracket);

    if (badgesEl) {
      if (model.empty) {
        badgesEl.innerHTML = `<span class="badge badge-muted">${model.totalTeams} equipo${model.totalTeams === 1 ? '' : 's'}</span>`;
      } else {
        const championChip = model.champion
          ? `<span class="badge badge-green">Campeón: ${escapeHtml(model.champion.nombre)}</span>`
          : '';
        badgesEl.innerHTML = `
          <span class="badge badge-amber">${model.totalTeams} equipos</span>
          <span class="badge badge-cyan">${model.totalRounds} ronda${model.totalRounds === 1 ? '' : 's'}</span>
          ${championChip}
        `;
      }
    }

    container.innerHTML = html;
  }

  async function verificarSesionAdminBracket() {
    try {
      const { data: sessData } = await state.supabase.auth.getSession();
      if (!sessData?.session) {
        state.esAdminBracket = false;
        renderClasificatoriaPublica();
        return;
      }
      const { error } = await state.supabase.rpc('admin_obtener_datos');
      state.esAdminBracket = !error;
    } catch (_) {
      state.esAdminBracket = false;
    }
    renderClasificatoriaPublica();
  }

  async function handleAdminBracketLogin(e) {
    e.preventDefault();
    const errEl = $('admin-bracket-error');
    const btn = $('btn-submit-admin-bracket');
    setAlert(errEl, '');

    const email = ($('admin-bracket-email')?.value || '').trim();
    const password = $('admin-bracket-password')?.value || '';
    if (!email || !password) {
      setAlert(errEl, 'Ingresa correo y contraseña de administrador.', 'error');
      return;
    }

    await setButtonBusy(btn, true, 'Verificando...');
    try {
      const { error } = await state.supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setAlert(errEl, 'Credenciales inválidas.', 'error');
        return;
      }

      const { error: adminErr } = await state.supabase.rpc('admin_obtener_datos');
      if (adminErr) {
        await state.supabase.auth.signOut();
        setAlert(errEl, 'Tu cuenta no tiene permisos de administrador.', 'error');
        return;
      }

      state.esAdminBracket = true;
      $('form-admin-bracket-login')?.reset();
      closeModal('modal-admin-bracket');
      showToast('Modo Admin activado en la clasificatoria.', 'success');
      renderClasificatoriaPublica();
    } catch (err) {
      setAlert(errEl, err.message || 'No se pudo iniciar sesión.', 'error');
    } finally {
      await setButtonBusy(btn, false);
    }
  }

  async function handlePublicMarcarPerdedor(matchKey, perdedorId, ganadorId, btn) {
    await setButtonBusy(btn, true, '...');
    try {
      const { error } = await state.supabase.rpc('admin_marcar_perdedor_bracket', {
        p_match_key: matchKey,
        p_perdedor_id: perdedorId,
        p_ganador_id: ganadorId,
      });
      if (error) throw error;
      showToast('Resultado registrado: el ganador avanzó a la siguiente ronda.', 'success');
      await cargarTableroPublico(false);
    } catch (err) {
      showToast(err.message || 'No se pudo registrar el resultado.', 'error');
      renderClasificatoriaPublica();
    }
  }

  async function handlePublicDeshacerPartido(matchKey, btn) {
    await setButtonBusy(btn, true, '...');
    try {
      const { error } = await state.supabase.rpc('admin_deshacer_partido_bracket', {
        p_match_key: matchKey,
      });
      if (error) throw error;
      showToast('Resultado del cruce deshecho.', 'info');
      await cargarTableroPublico(false);
    } catch (err) {
      showToast(err.message || 'No se pudo deshacer el cruce.', 'error');
      renderClasificatoriaPublica();
    }
  }

  async function handlePublicReiniciarBracket(sortear, btn) {
    await setButtonBusy(btn, true, sortear ? 'Sorteando...' : 'Reiniciando...');
    try {
      const { error } = await state.supabase.rpc('admin_reiniciar_bracket', {
        p_sortear: sortear,
      });
      if (error) throw error;
      showToast(
        sortear
          ? 'Llave sorteada nuevamente con los equipos actuales.'
          : 'Resultados de la clasificatoria reiniciados.',
        'success'
      );
      await cargarTableroPublico(false);
    } catch (err) {
      showToast(err.message || 'No se pudo actualizar la clasificatoria.', 'error');
    } finally {
      await setButtonBusy(btn, false);
    }
  }

  // =========================================================================
  // Registro de participante
  // =========================================================================

  function updateModoRegistroUI() {
    const modo = document.querySelector('input[name="reg-modo"]:checked')?.value || 'crear_equipo';
    $('group-crear-equipo').hidden = modo !== 'crear_equipo';
    $('group-unirse-equipo').hidden = modo !== 'unirse_equipo';
    $('group-solitario-hint').hidden = modo !== 'solitario';
    populateRegistroEquipoSelect();
  }

  async function handleRegistroSubmit(event) {
    event.preventDefault();
    const feedback = $('reg-feedback');
    setAlert(feedback, null);

    if (!state.registroAbierto) {
      setAlert(feedback, 'El registro se encuentra cerrado actualmente.', 'error');
      return;
    }

    const nickname = $('reg-nickname').value.trim();
    const nombre = $('reg-nombre').value.trim();
    const grado = $('reg-grado').value.trim().toUpperCase();
    const telefono = sanitizeDigits($('reg-telefono').value);
    const pin = sanitizeDigits($('reg-pin').value);
    const modo = document.querySelector('input[name="reg-modo"]:checked')?.value || 'crear_equipo';
    const nombreEquipo = $('reg-equipo-nombre').value.trim();
    const equipoId = $('reg-equipo-select').value;

    if (nickname.length < 2 || nickname.length > 25) {
      setAlert(feedback, 'Ingresa tu nickname / gamertag (entre 2 y 25 caracteres).', 'error');
      return;
    }
    if (nombre.length < 3 || nombre.length > 100) {
      setAlert(feedback, 'Ingresa tu nombre completo (entre 3 y 100 caracteres).', 'error');
      return;
    }
    if (grado.length < 2 || grado.length > 15) {
      setAlert(feedback, 'Ingresa un grado y grupo válido (ejemplo: 9N).', 'error');
      return;
    }
    if (!/^\d{10,15}$/.test(telefono)) {
      setAlert(feedback, 'Ingresa un número de WhatsApp válido de 10 a 15 dígitos.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setAlert(feedback, 'Tu PIN personal debe tener exactamente 4 dígitos numéricos.', 'error');
      return;
    }
    if (modo === 'crear_equipo' && (nombreEquipo.length < 2 || nombreEquipo.length > 40)) {
      setAlert(feedback, 'El nombre del equipo debe tener entre 2 y 40 caracteres.', 'error');
      return;
    }
    if (modo === 'unirse_equipo' && !equipoId) {
      setAlert(feedback, 'Selecciona un equipo disponible de la lista.', 'error');
      return;
    }

    const submitBtn = $('btn-reg-submit');
    await setButtonBusy(submitBtn, true, 'REGISTRANDO...');

    try {
      const { data, error } = await state.supabase.rpc('registrar_participante', {
        p_invite_token: state.inviteToken,
        p_nickname: nickname,
        p_nombre_completo: nombre,
        p_grado_grupo: grado,
        p_telefono: telefono,
        p_pin: pin,
        p_modo: modo,
        p_nombre_equipo: modo === 'crear_equipo' ? nombreEquipo : null,
        p_equipo_id: modo === 'unirse_equipo' ? equipoId : null,
      });

      if (error) throw error;
      if (!data?.ok) {
        setAlert(feedback, data?.error || 'No se pudo completar el registro.', 'error');
        return;
      }

      $('form-registro').reset();
      $('reg-pin').type = 'password';
      $('btn-toggle-reg-pin').textContent = 'Mostrar';
      updateModoRegistroUI();

      setAlert(feedback, data.mensaje || '¡Registro completado!', 'success');
      showToast('Registro guardado correctamente.', 'success');
      await cargarTableroPublico(false);
    } catch (err) {
      console.error('Error en registro:', err);
      setAlert(feedback, err.message || 'Ocurrió un error al guardar tu registro.', 'error');
    } finally {
      await setButtonBusy(submitBtn, false);
    }
  }

  // =========================================================================
  // Modales de Solicitud Individual, Fusión y Salida de Equipo
  // =========================================================================

  function openModalSolicitudIndividual(equipoId) {
    const eq = state.tablero.equipos.find((e) => e.id === equipoId);
    if (!eq) return;

    state.modalContext.equipoDestinoId = equipoId;
    $('modal-ind-equipo-info').textContent = `Equipo destino: ${eq.nombre} (${eq.total_integrantes}/${MAX_POR_EQUIPO} integrantes — ${eq.cupos_disponibles} cupo${eq.cupos_disponibles === 1 ? '' : 's'})`;
    setAlert($('sol-ind-error'), null);
    $('sol-ind-pin').value = '';
    $('sol-ind-mensaje').value = '';
    $('sol-ind-msg-count').textContent = '0';

    const select = $('sol-ind-participante');
    const solitarios = state.tablero.solitarios;
    select.innerHTML = '<option value="">-- Selecciona tu nickname --</option>';
    solitarios.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.nickname;
      select.appendChild(opt);
    });

    const sinSolos = solitarios.length === 0;
    $('sol-ind-no-solitarios').hidden = !sinSolos;
    $('sol-ind-fields').hidden = sinSolos;

    openModal('modal-solicitud-individual');
  }

  async function handleSolicitudIndividualSubmit(event) {
    event.preventDefault();
    const errEl = $('sol-ind-error');
    setAlert(errEl, null);

    const participanteId = $('sol-ind-participante').value;
    const pin = sanitizeDigits($('sol-ind-pin').value);
    const mensaje = $('sol-ind-mensaje').value.trim();

    if (!participanteId) {
      setAlert(errEl, 'Selecciona tu nickname de la lista de solitarios.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setAlert(errEl, 'Ingresa tu PIN de 4 dígitos.', 'error');
      return;
    }

    const submitBtn = $('btn-sol-ind-submit');
    await setButtonBusy(submitBtn, true, 'Enviando...');

    try {
      const { data, error } = await state.supabase.rpc('solicitar_unirse_equipo', {
        p_invite_token: state.inviteToken,
        p_participante_id: participanteId,
        p_pin: pin,
        p_equipo_destino_id: state.modalContext.equipoDestinoId,
        p_mensaje: mensaje || null,
      });

      if (error) throw error;
      if (!data?.ok) {
        setAlert(errEl, data?.error || 'No se pudo enviar la solicitud.', 'error');
        return;
      }

      closeModal('modal-solicitud-individual');
      showToast(data.mensaje || 'Solicitud enviada.', 'success');
    } catch (err) {
      console.error('Error en solicitud individual:', err);
      setAlert(errEl, err.message || 'Error al enviar la solicitud.', 'error');
    } finally {
      await setButtonBusy(submitBtn, false);
    }
  }

  function populateDependentMembers(teamSelectEl, memberSelectEl) {
    const teamId = teamSelectEl.value;
    const eq = state.tablero.equipos.find((e) => e.id === teamId);
    memberSelectEl.innerHTML = '';

    if (!eq || !eq.integrantes?.length) {
      memberSelectEl.disabled = true;
      memberSelectEl.innerHTML = '<option value="">-- Primero selecciona tu equipo --</option>';
      return;
    }

    memberSelectEl.disabled = false;
    memberSelectEl.innerHTML = '<option value="">-- Selecciona tu nickname --</option>';
    eq.integrantes.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.es_lider ? `${m.nickname} ★ Líder` : m.nickname;
      memberSelectEl.appendChild(opt);
    });
  }

  function openModalSolicitudFusion(equipoDestinoId) {
    const eqDestino = state.tablero.equipos.find((e) => e.id === equipoDestinoId);
    if (!eqDestino) return;

    const compatibles = getCompatibleOriginTeams(eqDestino);
    if (compatibles.length === 0) {
      showToast('No hay equipos compatibles para fusionarse con esta escuadra.', 'info');
      return;
    }

    state.modalContext.equipoDestinoId = equipoDestinoId;
    $('modal-fus-equipo-info').textContent = `Equipo destino: ${eqDestino.nombre} (${eqDestino.total_integrantes}/${MAX_POR_EQUIPO} integrantes)`;
    setAlert($('sol-fus-error'), null);
    $('sol-fus-pin').value = '';
    $('sol-fus-mensaje').value = '';
    $('sol-fus-msg-count').textContent = '0';

    const originSelect = $('sol-fus-equipo-origen');
    originSelect.innerHTML = '<option value="">-- Selecciona tu equipo --</option>';
    compatibles.forEach((eq) => {
      const opt = document.createElement('option');
      opt.value = eq.id;
      opt.textContent = `${eq.nombre} (${eq.total_integrantes} integrante${eq.total_integrantes === 1 ? '' : 's'})`;
      originSelect.appendChild(opt);
    });

    populateDependentMembers(originSelect, $('sol-fus-participante'));
    openModal('modal-solicitud-fusion');
  }

  async function handleSolicitudFusionSubmit(event) {
    event.preventDefault();
    const errEl = $('sol-fus-error');
    setAlert(errEl, null);

    const originTeamId = $('sol-fus-equipo-origen').value;
    const participanteId = $('sol-fus-participante').value;
    const pin = sanitizeDigits($('sol-fus-pin').value);
    const mensaje = $('sol-fus-mensaje').value.trim();

    if (!originTeamId || !participanteId) {
      setAlert(errEl, 'Selecciona tu equipo actual y tu nickname.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setAlert(errEl, 'Ingresa tu PIN de 4 dígitos.', 'error');
      return;
    }

    const submitBtn = $('btn-sol-fus-submit');
    await setButtonBusy(submitBtn, true, 'Enviando...');

    try {
      const { data, error } = await state.supabase.rpc('solicitar_fusion_equipos', {
        p_invite_token: state.inviteToken,
        p_participante_id: participanteId,
        p_pin: pin,
        p_equipo_destino_id: state.modalContext.equipoDestinoId,
        p_mensaje: mensaje || null,
      });

      if (error) throw error;
      if (!data?.ok) {
        setAlert(errEl, data?.error || 'No se pudo enviar la solicitud de fusión.', 'error');
        return;
      }

      closeModal('modal-solicitud-fusion');
      showToast(data.mensaje || 'Solicitud de fusión enviada.', 'success');
    } catch (err) {
      console.error('Error en solicitud de fusión:', err);
      setAlert(errEl, err.message || 'Error al enviar la solicitud de fusión.', 'error');
    } finally {
      await setButtonBusy(submitBtn, false);
    }
  }

  function openModalSalirEquipo() {
    setAlert($('salir-error'), null);
    $('salir-pin').value = '';

    const equiposConGente = state.tablero.equipos.filter((eq) => (eq.integrantes || []).length > 0);
    const sinEquipos = equiposConGente.length === 0;
    $('salir-no-equipos').hidden = !sinEquipos;
    $('salir-fields').hidden = sinEquipos;

    const eqSelect = $('salir-equipo-select');
    eqSelect.innerHTML = '<option value="">-- Selecciona tu equipo --</option>';
    equiposConGente.forEach((eq) => {
      const opt = document.createElement('option');
      opt.value = eq.id;
      opt.textContent = `${eq.nombre} (${eq.total_integrantes}/${MAX_POR_EQUIPO})`;
      eqSelect.appendChild(opt);
    });

    populateDependentMembers(eqSelect, $('salir-participante-select'));
    openModal('modal-salir-equipo');
  }

  async function handleSalirEquipoSubmit(event) {
    event.preventDefault();
    const errEl = $('salir-error');
    setAlert(errEl, null);

    const eqId = $('salir-equipo-select').value;
    const participanteId = $('salir-participante-select').value;
    const pin = sanitizeDigits($('salir-pin').value);

    if (!eqId || !participanteId) {
      setAlert(errEl, 'Selecciona tu equipo y tu nickname.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setAlert(errEl, 'Ingresa tu PIN de 4 dígitos.', 'error');
      return;
    }

    const submitBtn = $('btn-salir-submit');
    await setButtonBusy(submitBtn, true, 'Procesando...');

    try {
      const { data, error } = await state.supabase.rpc('salir_de_equipo', {
        p_invite_token: state.inviteToken,
        p_participante_id: participanteId,
        p_pin: pin,
      });

      if (error) throw error;
      if (!data?.ok) {
        setAlert(errEl, data?.error || 'No se pudo procesar tu salida.', 'error');
        return;
      }

      closeModal('modal-salir-equipo');
      showToast(data.mensaje || 'Has salido de tu equipo.', 'success');
      await cargarTableroPublico(false);
    } catch (err) {
      console.error('Error al salir de equipo:', err);
      setAlert(errEl, err.message || 'Ocurrió un error al salir del equipo.', 'error');
    } finally {
      await setButtonBusy(submitBtn, false);
    }
  }

  function openModalCrearEquipo() {
    setAlert($('crear-eq-error'), null);
    $('crear-eq-nombre').value = '';
    $('crear-eq-pin').value = '';

    const select = $('crear-eq-participante');
    const solitarios = state.tablero.solitarios;
    select.innerHTML = '<option value="">-- Selecciona tu nickname --</option>';
    solitarios.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.nickname;
      select.appendChild(opt);
    });

    const sinSolos = solitarios.length === 0;
    $('crear-eq-no-solitarios').hidden = !sinSolos;
    $('crear-eq-fields').hidden = sinSolos;

    openModal('modal-crear-equipo');
  }

  async function handleCrearEquipoSubmit(event) {
    event.preventDefault();
    const errEl = $('crear-eq-error');
    setAlert(errEl, null);

    const participanteId = $('crear-eq-participante').value;
    const nombreEquipo = $('crear-eq-nombre').value.trim();
    const pin = sanitizeDigits($('crear-eq-pin').value);

    if (!participanteId) {
      setAlert(errEl, 'Selecciona tu nickname de la lista de solitarios.', 'error');
      return;
    }
    if (nombreEquipo.length < 2 || nombreEquipo.length > 40) {
      setAlert(errEl, 'El nombre del equipo debe tener entre 2 y 40 caracteres.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setAlert(errEl, 'Ingresa tu PIN de 4 dígitos.', 'error');
      return;
    }

    const submitBtn = $('btn-crear-eq-submit');
    await setButtonBusy(submitBtn, true, 'Creando...');

    try {
      const { data, error } = await state.supabase.rpc('crear_equipo_solitario', {
        p_invite_token: state.inviteToken,
        p_participante_id: participanteId,
        p_pin: pin,
        p_nombre_equipo: nombreEquipo,
      });

      if (error) throw error;
      if (!data?.ok) {
        setAlert(errEl, data?.error || 'No se pudo crear el equipo.', 'error');
        return;
      }

      closeModal('modal-crear-equipo');
      showToast(data.mensaje || 'Equipo creado correctamente.', 'success');
      await cargarTableroPublico(false);
    } catch (err) {
      console.error('Error al crear equipo:', err);
      setAlert(errEl, err.message || 'Ocurrió un error al crear el equipo.', 'error');
    } finally {
      await setButtonBusy(submitBtn, false);
    }
  }

  // =========================================================================
  // Inicialización y Listeners
  // =========================================================================

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
      });
    });

    $('btn-refresh').addEventListener('click', async () => {
      await cargarTableroPublico(true);
    });

    $('btn-refrescar-bracket')?.addEventListener('click', async () => {
      await cargarTableroPublico(true);
    });

    $('btn-bracket-admin-toggle')?.addEventListener('click', async () => {
      if (state.esAdminBracket) {
        await state.supabase.auth.signOut();
        state.esAdminBracket = false;
        renderClasificatoriaPublica();
        showToast('Modo Admin cerrado.', 'info');
      } else {
        setAlert($('admin-bracket-error'), '');
        $('modal-admin-bracket').hidden = false;
        $('admin-bracket-email')?.focus();
      }
    });

    $('btn-pub-bracket-sortear')?.addEventListener('click', (e) => {
      handlePublicReiniciarBracket(true, e.currentTarget);
    });

    $('btn-pub-bracket-reiniciar')?.addEventListener('click', (e) => {
      handlePublicReiniciarBracket(false, e.currentTarget);
    });

    $('bracket-public-container')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bracket-action]');
      if (!btn || !state.esAdminBracket) return;
      const action = btn.dataset.bracketAction;
      if (action === 'marcar-perdedor') {
        handlePublicMarcarPerdedor(
          btn.dataset.matchKey,
          btn.dataset.perdedorId,
          btn.dataset.ganadorId,
          btn
        );
      } else if (action === 'deshacer-partido') {
        handlePublicDeshacerPartido(btn.dataset.matchKey, btn);
      }
    });

    $('form-admin-bracket-login')?.addEventListener('submit', handleAdminBracketLogin);

    $('reg-grado').addEventListener('input', (e) => {
      e.target.value = e.target.value.toUpperCase();
    });

    ['reg-telefono', 'reg-pin', 'sol-ind-pin', 'sol-fus-pin', 'salir-pin', 'crear-eq-pin'].forEach((id) => {
      const input = $(id);
      if (input) {
        input.addEventListener('input', (e) => {
          e.target.value = sanitizeDigits(e.target.value);
        });
      }
    });

    $('btn-toggle-reg-pin').addEventListener('click', () => {
      const pinInput = $('reg-pin');
      const showing = pinInput.type === 'text';
      pinInput.type = showing ? 'password' : 'text';
      $('btn-toggle-reg-pin').textContent = showing ? 'Mostrar' : 'Ocultar';
    });

    document.querySelectorAll('input[name="reg-modo"]').forEach((radio) => {
      radio.addEventListener('change', updateModoRegistroUI);
    });

    $('form-registro').addEventListener('submit', handleRegistroSubmit);

    $('tablero-busqueda').addEventListener('input', (e) => {
      state.boardSearch = e.target.value;
      renderTableroPublico();
    });

    document.querySelectorAll('[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.boardFilter = chip.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });
        renderTableroPublico();
      });
    });

    $('btn-abrir-crear-equipo').addEventListener('click', openModalCrearEquipo);
    $('btn-abrir-salir').addEventListener('click', openModalSalirEquipo);

    $('tablero-contenido').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const equipoId = btn.dataset.equipoId;

      if (action === 'solicitar-unirse') {
        openModalSolicitudIndividual(equipoId);
      } else if (action === 'solicitar-fusion') {
        openModalSolicitudFusion(equipoId);
      } else if (action === 'abrir-crear-equipo') {
        openModalCrearEquipo();
      }
    });

    document.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }
      if (e.target.classList.contains('modal-backdrop')) {
        e.target.hidden = true;
      }
      const goRegBtn = e.target.closest('[data-action="ir-a-registro"]');
      if (goRegBtn) {
        closeAllModals();
        switchTab('registro');
        const radioSolitario = document.querySelector('input[name="reg-modo"][value="solitario"]');
        if (radioSolitario) {
          radioSolitario.checked = true;
          updateModoRegistroUI();
        }
        $('reg-nickname').focus();
      }
      const goRegCreateBtn = e.target.closest('[data-action="ir-a-registro-crear"]');
      if (goRegCreateBtn) {
        closeAllModals();
        switchTab('registro');
        const radioCrear = document.querySelector('input[name="reg-modo"][value="crear_equipo"]');
        if (radioCrear) {
          radioCrear.checked = true;
          updateModoRegistroUI();
        }
        $('reg-nickname').focus();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllModals();
    });

    $('sol-ind-mensaje').addEventListener('input', (e) => {
      $('sol-ind-msg-count').textContent = String(e.target.value.length);
    });
    $('sol-fus-mensaje').addEventListener('input', (e) => {
      $('sol-fus-msg-count').textContent = String(e.target.value.length);
    });

    $('sol-fus-equipo-origen').addEventListener('change', () => {
      populateDependentMembers($('sol-fus-equipo-origen'), $('sol-fus-participante'));
    });

    $('salir-equipo-select').addEventListener('change', () => {
      populateDependentMembers($('salir-equipo-select'), $('salir-participante-select'));
    });

    $('form-solicitud-individual').addEventListener('submit', handleSolicitudIndividualSubmit);
    $('form-solicitud-fusion').addEventListener('submit', handleSolicitudFusionSubmit);
    $('form-salir-equipo').addEventListener('submit', handleSalirEquipoSubmit);
    $('form-crear-equipo').addEventListener('submit', handleCrearEquipoSubmit);
  }

  function resolveInviteToken() {
    const params = new URLSearchParams(window.location.search);
    const urlToken = (params.get('inv') || '').trim();
    if (urlToken) return urlToken;

    try {
      return (window.sessionStorage.getItem(SESSION_KEY) || '').trim();
    } catch (_) {
      return '';
    }
  }

  async function init() {
    if (!window.supabase?.createClient) {
      showLockedGate('Error al inicializar la conexión segura.', false);
      return;
    }

    if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_PUBLISHABLE_KEY) {
      showLockedGate('Falta configuración de conexión.', false);
      return;
    }

    state.supabase = window.supabase.createClient(
      CONFIG.SUPABASE_URL,
      CONFIG.SUPABASE_PUBLISHABLE_KEY
    );

    bindEvents();
    updateModoRegistroUI();

    state.inviteToken = resolveInviteToken();
    if (!state.inviteToken) {
      showLockedGate(
        'Acceso privado: se requiere el enlace oficial de invitación.',
        true
      );
      return;
    }

    await cargarTableroPublico(false);
    await verificarSesionAdminBracket();

    if (!state.bracketPollTimer) {
      state.bracketPollTimer = window.setInterval(() => {
        if (!document.hidden && state.activeTab === 'clasificatoria') {
          cargarTableroPublico(false);
        }
      }, 20000);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
