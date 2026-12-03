(function (root) {
    'use strict';

    const TIME_ZONE = 'Europe/Madrid';
    const CALENDAR_HASH = '#calendario-publico';
    const CALENDAR_HASH_ALIASES = Object.freeze([
        CALENDAR_HASH,
        '#calendario',
        '#horario',
        '#horarios',
        '#calendar',
        '#agenda'
    ]);

    function isCalendarHash(hash) {
        return CALENDAR_HASH_ALIASES.includes((hash || '').toLowerCase());
    }

    const WEEK_DAYS_BASE = 6;
    const REFRESH_INTERVAL_MS = 60_000;
    const MAX_DEEP_LINK_DAYS = 120;
    const OFFLINE_REFRESH_DEBOUNCE_MS = 450;
    const DIRECT_SELECT = [
        'id',
        'nombre',
        'fecha_inicio',
        'fecha_fin',
        'duracion_minutos',
        'capacidad_max',
        'profesor_id',
        'profesor2_id',
        'tipo_clase',
        'tipo_clase_id',
        'metodo_pago',
        'stripe_lookup_key',
        'activa',
        'es_especial',
        'es_gratuita',
        'companion_modality',
        'profesionales!inner(id,nombre,apellidos,color,visible_publico)'
    ].join(',');

    // Modalidades de Yoga en Compañía: alias de URL -> valor en clases.companion_modality
    const COMPANION_MODALITY_MAP = {
        colegas: 'colegas',
        colega: 'colegas',
        compania_colegas: 'colegas',
        pareja: 'pareja',
        parejas: 'pareja',
        compania_pareja: 'pareja',
        hijo: 'hijo',
        hijos: 'hijo',
        compania_hijo: 'hijo',
        abuela: 'abuela',
        abuelas: 'abuela',
        abuelo: 'abuela',
        compania_abuela: 'abuela',
        madre: 'madre',
        madre_hija: 'madre',
        'madre-hija': 'madre',
        '50_anos': 'madre'
    };
    const COMPANION_MODALITY_LABELS = {
        colegas: 'Yoga con colegas',
        pareja: 'Yoga con tu pareja',
        hijo: 'Yoga con tu hijo/a',
        abuela: 'Yoga con tu abuela/nieta',
        madre: 'Yoga con tu Madre/Hija'
    };
    function normalizeCompanionModality(value) {
        return COMPANION_MODALITY_MAP[String(value || '').toLowerCase().trim()] || '';
    }

    const copy = {
        es: {
            back: 'Inicio',
            sessions: 'Ver sesiones',
            live: 'Horario conectado en directo',
            schedule: 'Horario',
            weekly: ' semanal',
            intro: 'Elige tu momento. Cada cambio realizado en el estudio aparece aquí automáticamente.',
            today: 'Hoy',
            weekOf: 'Semana del',
            filter: 'Filtrar por práctica',
            clear: 'Quitar filtros',
            errorTitle: 'No hemos podido cargar el horario',
            errorText: 'Comprueba tu conexión y vuelve a intentarlo.',
            retry: 'Reintentar',
            emptyTitle: 'Esta semana respira un poco más despacio',
            emptyTitleFiltered: 'Esta combinación no tiene clases esta semana',
            emptyClearAll: 'Quitar filtros y ver la semana siguiente',
            emptyText: 'No hay clases publicadas para esta selección.',
            emptyFiltered: 'No hay clases de esta práctica en la semana seleccionada. Puedes cambiar de semana o quitar los filtros.',
            nextWeek: 'Ver semana siguiente',
            caption: 'Horario semanal público de GEN Yoga',
            updated: 'Datos actualizados desde el estudio',
            staleData: 'Sin conexión: se conserva la última parrilla disponible. Las plazas pueden haber cambiado.',
            timezone: 'Horario de Albacete · Europe/Madrid',
            facilitiesEyebrow: 'El espacio',
            facilitiesTitle: 'Instalaciones',
            facilitiesIntro: 'Luz, calma y todo lo necesario para que llegues, respires y solo tengas que estar.',
            facilityOne: 'Sala de práctica',
            facilityTwo: 'Luz y amplitud',
            facilityThree: 'Todo preparado',
            facilityFour: 'Un rincón para llegar',
            facilityFive: 'Atención cercana',
            all: 'Todas',
            time: 'Hora',
            loading: 'Consultando el horario del estudio…',
            loadedOne: '1 clase publicada',
            loadedMany: '{count} clases publicadas',
            refreshed: 'Actualizado a las {time}',
            available: 'Disponible',
            availableReservation: 'Reserva Disponible',
            checkSpot: 'Consultar plaza',
            spotsOne: '1 libre',
            spotsMany: '{count} libres',
            full: 'Completa',
            finished: 'Finalizada',
            closed: 'Reserva Cerrada',
            buy: 'Comprar o reservar',
            workshop: 'Reservar clase especial',
            noDayClasses: 'No hay clases publicadas para este día.',
            selectedStyle: 'Mostrando {style}',
            selectedTeacher: 'con {teacher}',
            previousWeek: 'Semana anterior',
            followingWeek: 'Semana siguiente',
            viewTeacher: 'Ver el perfil de {teacher}',
            classAction: '{action}: {name}, {date}, de {start} a {end}',
            vinyasa: 'Power Vinyasa',
            powerVinyasa: 'Power Vinyasa',
            integral: 'Yoga Integral Adaptado',
            restorative: 'Yoga Restaurativo',
            men: 'Yoga Alineación',
            alignment: 'Yoga Alineación',
            everyone: 'Yoga para Todos',
            therapeutic: 'Yoga terapéutico',
            silviaYoga: 'Yoga con Silvia',
            ayurveda: 'Yoga y Ayurveda',
            introductory: 'Sesión Introductoria',
            special: 'Talleres',
            filterPractice: 'Filtrar por práctica',
            filterSpecialist: 'Filtrar por profesional',
            filterWorkshop: 'Filtrar por taller o evento',
            calendar_mode_all: 'Calendario Global',
            calendar_mode_classes: 'Clases de Yoga',
            calendar_mode_consultations: 'Consultas',
            calendar_mode_workshops: 'Eventos y Clases Especiales',
            calendar_spot_free: 'Disponible',
            calendar_spot_occupied: 'Ocupada',
            calendar_book_consultation: 'Reservar consulta'
        },
        en: {
            back: 'Home',
            sessions: 'View sessions',
            live: 'Live connected schedule',
            schedule: 'Schedule',
            weekly: ' weekly',
            intro: 'Choose your moment. Every studio change appears here automatically.',
            today: 'Today',
            weekOf: 'Week of',
            filter: 'Filter by practice',
            clear: 'Clear filters',
            errorTitle: 'We could not load the schedule',
            errorText: 'Check your connection and try again.',
            retry: 'Try again',
            emptyTitle: 'A quieter week to breathe',
            emptyTitleFiltered: 'No classes match this filter this week',
            emptyClearAll: 'Clear filters and view next week',
            emptyText: 'There are no published classes for this selection.',
            emptyFiltered: 'There are no classes for this practice in the selected week. Change week or clear the filters.',
            nextWeek: 'View next week',
            caption: 'GEN Yoga public weekly schedule',
            updated: 'Live data from the studio',
            staleData: 'Offline: showing the last available schedule. Spots may have changed.',
            timezone: 'Albacete time · Europe/Madrid',
            facilitiesEyebrow: 'The space',
            facilitiesTitle: 'Facilities',
            facilitiesIntro: 'Light, calm and everything you need to arrive, breathe and simply be.',
            facilityOne: 'Practice room',
            facilityTwo: 'Light and openness',
            facilityThree: 'Everything ready',
            facilityFour: 'A place to arrive',
            facilityFive: 'Personal attention',
            all: 'All',
            time: 'Time',
            loading: 'Checking the studio schedule…',
            loadedOne: '1 class published',
            loadedMany: '{count} classes published',
            refreshed: 'Updated at {time}',
            available: 'Available',
            availableReservation: 'Booking Available',
            checkSpot: 'Check spot',
            spotsOne: '1 spot',
            spotsMany: '{count} spots',
            full: 'Full',
            finished: 'Finished',
            closed: 'Booking Closed',
            buy: 'Buy or book',
            workshop: 'Book special class',
            noDayClasses: 'There are no published classes on this day.',
            selectedStyle: 'Showing {style}',
            selectedTeacher: 'with {teacher}',
            previousWeek: 'Previous week',
            followingWeek: 'Next week',
            viewTeacher: 'View {teacher} profile',
            classAction: '{action}: {name}, {date}, from {start} to {end}',
            vinyasa: 'Power Vinyasa',
            powerVinyasa: 'Power Vinyasa',
            integral: 'Adapted Integral Yoga',
            restorative: 'Restorative Yoga',
            men: 'Alignment Yoga',
            alignment: 'Alignment Yoga',
            everyone: 'Yoga for Everyone',
            therapeutic: 'Therapeutic yoga',
            silviaYoga: 'Yoga with Silvia',
            ayurveda: 'Yoga and Ayurveda',
            introductory: 'Introductory Session',
            special: 'Workshops',
            filterPractice: 'Filter by practice',
            filterSpecialist: 'Filter by specialist',
            filterWorkshop: 'Filter by workshop or event',
            calendar_mode_all: 'Global Schedule',
            calendar_mode_classes: 'Yoga Classes',
            calendar_mode_consultations: 'Consultations',
            calendar_mode_workshops: 'Events & Special Classes',
            calendar_spot_free: 'Available',
            calendar_spot_occupied: 'Occupied',
            calendar_book_consultation: 'Book consultation'
        }
    };

    const knownTeacherColors = Object.freeze({
        'angel-javier': '#7f9fc0',
        yanira: '#df7fa5',
        silvia: '#68704a',
        miriam: '#9a83b9',
        isabel: '#8f6b2d'
    });
    const consultationSlotStartMinutes = Object.freeze([
        9 * 60 + 30,
        10 * 60 + 30,
        11 * 60 + 30,
        12 * 60 + 30,
        17 * 60,
        18 * 60,
        19 * 60,
        20 * 60
    ]);
    const silviaConsultationSlotStartMinutes = Object.freeze([
        15 * 60,
        16 * 60 + 30,
        18 * 60
    ]);
    // Silvia ofrece consultas de Ayurveda todos los viernes (15:00, 16:30 y 18:00).
    // La paridad quincenal antigua (ancla 2026-06-19) se retiró en v16.3: el estudio
    // programa los viernes que necesita y el calendario público muestra cada fila
    // activa de la base de datos sin volver a filtrar por quincena.
    const consultationWeekdays = Object.freeze({
        miriam: Object.freeze([2, 3]),
        isabel: Object.freeze([2, 4])
    });
    const SEASON_START_WEEK = '2026-08-24';
    const SEASON_START_DATE = '2026-08-24';

    function defaultWeekStart() {
        const currentMonday = mondayFor(todayKeyMadrid());
        return currentMonday < SEASON_START_WEEK ? SEASON_START_WEEK : currentMonday;
    }

    const state = {
        initialized: false,
        open: false,
        client: null,
        mode: 'clases',
        oferta: '',
        weekStart: '',
        classes: [],
        typeColors: new Map(),
        workshopPrices: new Map(),
        typeColorsLoaded: false,
        style: '',
        teacher: '',
        classId: null,
        selectedDay: '',
        loading: false,
        lastBackgroundRefreshAt: 0,
        networkTimer: null,
        error: null,
        availabilityExact: false,
        rpcAvailable: null,
        targetResolved: true,
        explicitWeek: false,
        requestSerial: 0,
        lastUpdated: null,
        lastFocus: null,
        historyPushed: false,
        realtimeChannel: null,
        reloadTimer: null,
        pollingTimer: null,
        dirty: false,
        inertSiblings: [],
        pendingOpenOptions: null
    };

    const el = {};

    function currentLanguage() {
        return root.currentLang === 'en' ? 'en' : 'es';
    }

    function locale() {
        return currentLanguage() === 'en' ? 'en-GB' : 'es-ES';
    }

    function text(key, replacements) {
        let value = copy[currentLanguage()]?.[key] || copy.es?.[key] || '';
        if (!value) {
            // Clean fallback: remove technical prefix and formatting
            value = String(key || '')
                .replace(/^calendar_mode_/, '')
                .replace(/^calendar_spot_/, '')
                .replace(/^calendar_/, '')
                .replace(/_/g, ' ');
        }
        Object.entries(replacements || {}).forEach(([name, replacement]) => {
            value = value.replace(`{${name}}`, String(replacement));
        });
        return value;
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function safePositiveInteger(value) {
        const number = Number(value);
        return Number.isSafeInteger(number) && number > 0 ? number : null;
    }

    function stripDiacritics(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function slugify(value) {
        return stripDiacritics(value)
            .toLowerCase()
            .replace(/&/g, ' y ')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80);
    }

    function canonicalStyle(value) {
        const normalized = stripDiacritics(value)
            .toLowerCase()
            .replace(/[-_]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        if (!normalized) return '';
        if (normalized.includes('introductor') || normalized.includes('bienvenida') || normalized.includes('gratis') || normalized.includes('prueba') || normalized.includes('clase abierta') || normalized.includes('abierta')) return 'sesion-introductoria';
        if (normalized.includes('power') && normalized.includes('vinyasa')) return 'power-vinyasa';
        if (normalized.includes('integral')) return 'yoga-integral-adaptado';
        if (normalized.includes('restaur') || normalized.includes('suave')) return 'restaurativa';
        if (normalized.includes('alineac') || normalized.includes('hombre')) return 'yoga-alineacion';
        if (normalized.includes('para todos') || normalized.includes('for everyone')) return 'yoga-para-todos';
        if (normalized.includes('autoayuda')) return 'grupo-autoayuda';
        if (normalized.includes('grupo') && normalized.includes('terapeut')) return 'grupo-terapeutico';
        if (normalized.includes('terapeut')) return 'yoga-terapeutico';
        if (normalized.includes('aryuved') || normalized.includes('ayurved')) return 'ayurveda';
        if (normalized.includes('silvia') && normalized.includes('yoga')) return 'yoga-con-silvia';
        if (normalized.includes('taller') || normalized.includes('especial')) return 'taller';
        if (normalized.includes('vinyasa')) return 'power-vinyasa';
        return slugify(normalized);
    }

    function publicClassName(value) {
        const original = String(value || '').trim();
        const normalized = stripDiacritics(original).toLowerCase().replace(/\s+/g, ' ');
        if (normalized === 'yoga aryuveda' || normalized === 'yoga ayurveda') return 'Yoga y Ayurveda';
        if (normalized === 'yoga (silvia) consultas') return 'Yoga con Silvia';
        if (normalized.includes('hombres') || normalized.includes('hombre')) return 'Yoga Alineación';
        return original;
    }

    function normalizeTeacherParam(value) {
        const slug = slugify(value);
        if (slug === 'angel' || slug === 'angel-javier' || slug === 'angeljavier') return 'angel-javier';
        return slug;
    }

    function teacherSlug(profile) {
        const fromShared = root.GENTeacherProfiles?.getSlug?.(profile);
        if (fromShared) return normalizeTeacherParam(fromShared);

        const identity = `${profile?.nombre || ''} ${profile?.apellidos || ''} ${profile?.email || ''}`.toLowerCase();
        if (identity.includes('yanira')) return 'yanira';
        if (identity.includes('miriam') || identity.includes('respira')) return 'miriam';
        if (identity.includes('silvia') || identity.includes('sil-hada')) return 'silvia';
        if (identity.includes('isabel') || identity.includes('isarodriguez')) return 'isabel';
        if (identity.includes('ángel') || identity.includes('angel')) return 'angel-javier';
        return slugify(identity) || (safePositiveInteger(profile?.id) ? `profesor-${profile.id}` : 'profesor');
    }

    function consultationStartMinutesFor(profile, dateKey) {
        const validDate = validDateKey(dateKey);
        if (!validDate) return [];

        const weekday = new Date(`${validDate}T12:00:00Z`).getUTCDay() || 7;
        const slug = teacherSlug(profile);
        const allowedWeekdays = consultationWeekdays[slug];
        if (allowedWeekdays) {
            return allowedWeekdays.includes(weekday) ? consultationSlotStartMinutes : [];
        }

        if (slug === 'silvia') {
            // v16.3: consultas todos los viernes, sin paridad quincenal. La base de
            // datos es la fuente de verdad: si el estudio crea el hueco, se muestra.
            return weekday === 5
                ? silviaConsultationSlotStartMinutes
                : [];
        }
        return [];
    }

    function consultationDurationMinutesFor(profile) {
        return teacherSlug(profile) === 'silvia' ? 90 : 60;
    }

    function isCanonicalConsultationClass(item) {
        if (!item) return false;
        if (item?.professor?.slug === 'silvia') {
            // v16.3 (causa raíz del 30-oct invisible): el calendario público no debe
            // revalidar reglas de negocio sobre filas ya creadas por el estudio.
            // Toda consulta real de Silvia en base de datos se muestra; la paridad
            // quincenal y los horarios de reserva se controlan al reservar, no al ver.
            return item.classType === 'nutricion'
                || item.classType === 'consulta'
                || item.classType === 'consulta_grupal'
                || item.classType === 'psicologia';
        }
        if (item?.professor?.slug === 'angel-javier') {
            if (item.startMinutes >= 1260) return false;
            if (item.startMinutes === 1080 && item.durationMinutes === 60) return false;
        }
        return true;
    }

    function isPublicScheduleSlot(profile, dateKey) {
        const validDate = validDateKey(dateKey);
        if (!validDate) return false;
        const weekday = new Date(`${validDate}T12:00:00Z`).getUTCDay();
        return !(teacherSlug(profile) === 'angel-javier' && weekday === 5);
    }

    function validDateKey(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '';
        const date = new Date(`${value}T12:00:00Z`);
        return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? '' : value;
    }

    function addDays(dateKey, amount) {
        const date = new Date(`${dateKey}T12:00:00Z`);
        date.setUTCDate(date.getUTCDate() + amount);
        return date.toISOString().slice(0, 10);
    }

    function mondayFor(dateKey) {
        const valid = validDateKey(dateKey) || todayKeyMadrid();
        const date = new Date(`${valid}T12:00:00Z`);
        const weekday = date.getUTCDay() || 7;
        return addDays(valid, 1 - weekday);
    }

    function dateKeyPartsInMadrid(dateValue) {
        const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
        if (Number.isNaN(date.getTime())) return null;

        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: TIME_ZONE,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            hourCycle: 'h23'
        }).formatToParts(date);
        const mapped = Object.fromEntries(parts.map(part => [part.type, part.value]));
        const hour = Number(mapped.hour) === 24 ? 0 : Number(mapped.hour);
        return {
            dateKey: `${mapped.year}-${mapped.month}-${mapped.day}`,
            hour,
            minute: Number(mapped.minute),
            minutes: hour * 60 + Number(mapped.minute)
        };
    }

    function todayKeyMadrid() {
        return dateKeyPartsInMadrid(new Date())?.dateKey || new Date().toISOString().slice(0, 10);
    }

    function formatDateKey(dateKey, options) {
        const date = new Date(`${dateKey}T12:00:00Z`);
        return new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options }).format(date);
    }

    function formatTime(dateValue) {
        return new Intl.DateTimeFormat(locale(), {
            timeZone: TIME_ZONE,
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            hourCycle: 'h23'
        }).format(new Date(dateValue));
    }

    function formatMinutes(minutes) {
        const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
        const mins = String(minutes % 60).padStart(2, '0');
        return `${hours}:${mins}`;
    }

    function weekRangeLabel(weekStart) {
        const weekEnd = addDays(weekStart, 6);
        const startYear = weekStart.slice(0, 4);
        const endYear = weekEnd.slice(0, 4);
        const startMonth = weekStart.slice(5, 7);
        const endMonth = weekEnd.slice(5, 7);

        if (startYear === endYear && startMonth === endMonth) {
            const startDay = formatDateKey(weekStart, { day: 'numeric' });
            const end = formatDateKey(weekEnd, { day: 'numeric', month: 'short', year: 'numeric' });
            return `${startDay} – ${end}`;
        }

        const start = formatDateKey(weekStart, {
            day: 'numeric',
            month: 'short',
            ...(startYear !== endYear ? { year: 'numeric' } : {})
        });
        const end = formatDateKey(weekEnd, { day: 'numeric', month: 'short', year: 'numeric' });
        return `${start} – ${end}`;
    }

    function normaliseColor(value) {
        const color = String(value || '').trim();
        return /^#[0-9a-f]{6}$/i.test(color) ? color : '';
    }

    function normalizeClassRow(raw, exactAvailability) {
        const id = safePositiveInteger(raw?.id);
        const start = new Date(raw?.fecha_inicio);
        if (!id || Number.isNaN(start.getTime())) return null;

        const duration = Number(raw?.duracion_minutos);
        let end = new Date(raw?.fecha_fin);
        if (Number.isNaN(end.getTime()) || end <= start) {
            end = new Date(start.getTime() + (Number.isFinite(duration) && duration > 0 ? duration : 60) * 60_000);
        }

        const madridStart = dateKeyPartsInMadrid(start);
        if (!madridStart || madridStart.dateKey < SEASON_START_DATE) return null;
        const professional = Array.isArray(raw?.profesionales)
            ? raw.profesionales[0]
            : raw?.profesionales;
        const professionalVisible = Array.isArray(raw?.profesionales)
            ? raw.profesionales[0]?.visible_publico
            : raw?.profesionales?.visible_publico;
        // v16.3: la rama de consultas no filtraba por visibilidad y mostraba
        // huecos de profesionales ocultos. Solo se excluye el 'false' explícito
        // en consultas para no ocultar talleres o clases activas de instructores colaboradores.
        if (state.mode === 'consultas' && professionalVisible === false) return null;
        const professor = {
            id: safePositiveInteger(raw?.profesor_id ?? professional?.id),
            nombre: String(raw?.profesor_nombre ?? professional?.nombre ?? '').trim(),
            apellidos: String(raw?.profesor_apellidos ?? professional?.apellidos ?? '').trim(),
            color: normaliseColor(raw?.profesor_color ?? professional?.color)
        };
        professor.slug = teacherSlug(professor);
        const professor2 = {
            id: safePositiveInteger(raw?.profesor2_id),
            nombre: String(raw?.profesor2_nombre ?? raw?.profesor2?.nombre ?? '').trim(),
            apellidos: String(raw?.profesor2_apellidos ?? raw?.profesor2?.apellidos ?? '').trim(),
            color: normaliseColor(raw?.profesor2_color ?? raw?.profesor2?.color)
        };
        professor.displayName = `${professor.nombre} ${professor.apellidos}`.trim() || 'GEN Yoga';
        const professor2Name = `${professor2.nombre} ${professor2.apellidos}`.trim();
        if (professor2Name) {
            professor.displayName = `${professor.displayName} y ${professor2Name}`;
        }
        if (!isPublicScheduleSlot(professor, madridStart.dateKey)) return null;

        const freeSpots = Number(raw?.plazas_libres);
        const occupied = Number(raw?.ocupadas);
        const rawClassType = String(raw?.tipo_clase || '').toLowerCase().trim();
        const rawName = String(raw?.nombre || '').trim();
        const isIntroOrOpen = /introductor|bienvenida|abierta|gratis|prueba/i.test(rawName);
        const isClaseEspecial = !isIntroOrOpen && rawClassType !== 'taller' && (
            rawClassType === 'clase_especial'
            || rawClassType === 'especial'
            || rawName.toLowerCase().includes('flow y meditación')
            || rawName.toLowerCase().includes('flow y meditacion')
            || rawName.toLowerCase().includes('yoga y meditación')
            || rawName.toLowerCase().includes('yoga y meditacion')
            || (raw?.es_especial === true && !/taller|masterclass/i.test(rawName) && raw?.duracion_minutos === 75)
        );
        const isTaller = !isIntroOrOpen && !isClaseEspecial && (
            rawClassType === 'taller'
            || /taller|masterclass/i.test(rawName)
            || (raw?.es_especial === true && raw?.duracion_minutos === 120)
        );
        const isSpecial = isClaseEspecial || isTaller;
        const classType = isClaseEspecial ? 'clase_especial' : (isTaller ? 'taller' : (rawClassType || 'yoga'));
        const databaseName = publicClassName(
            rawName || (isClaseEspecial ? 'Clase Especial' : (isTaller ? 'Taller GEN Yoga' : 'Yoga'))
        );
        const name = professor.slug === 'angel-javier'
            && canonicalStyle(databaseName) === 'yoga-terapeutico'
            ? 'Yoga para Todos'
            : databaseName;

        const rawCap = Number(raw?.capacidad_max);
        const capacity = (classType === 'yoga' || classType === 'clase_especial')
            ? (Number.isFinite(rawCap) && rawCap > 0 && rawCap <= 10 ? rawCap : 10)
            : Math.max(0, rawCap || 0);

        let finalOccupied = exactAvailability && Number.isFinite(occupied) ? Math.max(0, occupied) : null;
        let finalFreeSpots = exactAvailability && Number.isFinite(freeSpots) ? Math.max(0, freeSpots) : null;
        if (exactAvailability) {
            if (finalOccupied !== null && capacity > 0) {
                finalFreeSpots = Math.max(0, capacity - finalOccupied);
            } else if (classType === 'yoga' && finalFreeSpots !== null && finalFreeSpots > 10) {
                finalFreeSpots = 10;
            }
        }
        const hours = Math.floor(madridStart.minutes / 60);
        const mins = madridStart.minutes % 60;
        const timeStr = String(hours).padStart(2, '0') + ':' + String(mins).padStart(2, '0');
        const profSlug = professor.slug || '';
        const isOfficialFree = Boolean(
            raw?.es_gratuita === true ||
            isIntroOrOpen ||
            ((madridStart.dateKey === '2026-08-30' && (timeStr === '10:00' || timeStr === '12:00') && profSlug.includes('angel')) ||
            ((madridStart.dateKey === '2026-09-01' || madridStart.dateKey === '2026-09-03') && timeStr === '19:00' && profSlug.includes('yanira')) ||
            (((madridStart.dateKey === '2026-09-01' && timeStr === '20:15') || (madridStart.dateKey === '2026-09-02' && timeStr === '11:30')) && (profSlug.includes('miriam') || classType === 'psicologia')) ||
            ((madridStart.dateKey === '2026-09-18' || madridStart.dateKey === '2026-09-25') && timeStr === '11:00' && profSlug.includes('silvia')) ||
            ((madridStart.dateKey === '2026-09-03' || madridStart.dateKey === '2026-09-22') && timeStr === '11:00' && (profSlug.includes('isabel') || classType === 'nutricion' || classType === 'psicologia')))
        );

        const complete = exactAvailability
            ? (raw?.completa === true || (finalFreeSpots !== null && finalFreeSpots <= 0))
            : null;

        return {
            id,
            name,
            start,
            end,
            dateKey: madridStart.dateKey,
            startMinutes: madridStart.minutes,
            durationMinutes: Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000)),
            capacity,
            occupied: finalOccupied,
            freeSpots: finalFreeSpots,
            complete,
            professor,
            classType,
            isSpecial,
            isFree: isOfficialFree,
            classTypeId: safePositiveInteger(raw?.tipo_clase_id),
            stripeLookupKey: String(raw?.stripe_lookup_key || raw?.metodo_pago || '').trim(),
            metodoPago: String(raw?.metodo_pago || '').trim(),
            companionModality: String(raw?.companion_modality || '').toLowerCase().trim(),
            style: canonicalStyle(name)
        };
    }

    function classMatchesFilters(item) {
        if (state.classId && item.id === state.classId) {
            return true;
        }
        if (state.oferta) {
            const ofKey = state.oferta.toLowerCase().trim();
            if (['yoga', 'bienvenida', 'gratis', 'intro', 'introductoria'].includes(ofKey)) {
                // v11.0: Todas las clases regulares de yoga son elegibles con el bono de bienvenida
                if (item.classType === 'taller' || item.isSpecial) return false;
            }
        }
        if (state.style) {
            if (state.style === 'taller' || state.style === 'especial') {
                if (item.classType !== 'taller' && item.classType !== 'especial' && item.classType !== 'clase_especial' && !item.isSpecial) {
                    return false;
                }
            } else if (state.style === 'sesion-introductoria') {
                const isIntro = item.style === 'sesion-introductoria' || String(item.name || '').toLowerCase().includes('introductoria') || String(item.name || '').toLowerCase().includes('abierta');
                if (!isIntro) return false;
            } else if (state.style === 'power-vinyasa' || state.style === 'vinyasa') {
                if (item.style !== 'power-vinyasa' && item.style !== 'vinyasa') return false;
            } else if (state.style === 'yoga-alineacion' || state.style === 'yoga-para-hombres') {
                if (item.style !== 'yoga-alineacion' && item.style !== 'yoga-para-hombres') return false;
            } else if (state.style === 'ayurveda') {
                const isAyu = item.style === 'ayurveda' || String(item.name || '').toLowerCase().includes('ayurved');
                if (!isAyu) return false;
            } else if (item.style !== state.style) {
                return false;
            }
        }
        if (state.teacher) {
            const teacherMatch = item.professor.slug === state.teacher
                || String(item.professor.id || '') === state.teacher;
            if (!teacherMatch) return false;
        }
        return true;
    }

    function filteredClasses() {
        return state.classes.filter(classMatchesFilters);
    }

    function styleLabel(style, sourceClasses) {
        const known = {
            'sesion-introductoria': text('introductory') || 'Sesión Introductoria de Yoga',
            'power-vinyasa': text('powerVinyasa'),
            vinyasa: text('powerVinyasa'),
            'yoga-integral-adaptado': text('integral') || 'Yoga Integral Adaptado',
            'yoga-integral': text('integral') || 'Yoga Integral Adaptado',
            restaurativa: text('restorative'),
            'yoga-alineacion': text('alignment'),
            'yoga-para-hombres': text('alignment'),
            'yoga-para-todos': text('everyone'),
            'yoga-terapeutico': text('therapeutic'),
            'yoga-con-silvia': text('silviaYoga'),
            ayurveda: text('ayurveda'),
            taller: text('special')
        };
        if (known[style]) return known[style];

        const sample = (sourceClasses || state.classes).find(item => item.style === style);
        if (sample?.name) return publicClassName(sample.name);
        return style
            .split('-')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    const defaultStyleColors = Object.freeze({
        'sesion-introductoria': '#047857',
        'power-vinyasa': '#df7fa5',
        vinyasa: '#df7fa5',
        'yoga-integral-adaptado': '#ee9785',
        'yoga-integral': '#ee9785',
        restaurativa: '#c3b89a',
        'yoga-alineacion': '#5A8A7A',
        'yoga-para-hombres': '#5A8A7A',
        'yoga-para-todos': '#7f9fc0',
        'yoga-terapeutico': '#68704a',
        'yoga-con-silvia': '#c9a74c',
        ayurveda: '#68704a',
        taller: '#c07238'
    });

    function eventColor(item) {
        if (item.companionModality) return '#D97706';
        if (state.mode === 'consultas' || item.classType === 'psicologia' || item.classType === 'nutricion' || item.classType === 'consulta' || item.classType === 'consulta_grupal') {
            if (item.professor?.slug && knownTeacherColors[item.professor.slug]) return knownTeacherColors[item.professor.slug];
            if (item.professor?.color) return item.professor.color;
        }
        if (item.classType === 'clase_especial') return '#475569';
        if (state.mode === 'talleres' || item.classType === 'taller' || item.classType === 'especial') {
            if (defaultStyleColors[item.style]) return defaultStyleColors[item.style];
            return '#c07238';
        }
        const byTypeId = item.classTypeId ? state.typeColors.get(`id:${item.classTypeId}`) : '';
        const byStyle = state.typeColors.get(`style:${item.style}`);
        if (byTypeId) return byTypeId;
        if (byStyle) return byStyle;
        if (defaultStyleColors[item.style]) return defaultStyleColors[item.style];
        if (item.professor?.color) return item.professor.color;
        return knownTeacherColors[item.professor?.slug] || '#d96542';
    }

    function bookingCutoffHours() {
        // Valor por defecto de seguridad: reservas cierran 1 hora antes del inicio.
        // El valor real de la política se lee desde configuración en el cliente de reservas (profile.html).
        return 1;
    }

    function resolveWorkshopPriceHint(item) {
        if (!item) return 'Plaza 25 €';

        // 1. Prioridad: Tarifa Stripe directa asignada al taller / evento (stripe_lookup_key o metodo_pago)
        const rawLookup = String(item.stripeLookupKey || item.metodoPago || '').trim();
        const normLookup = rawLookup.toLowerCase();

        if (normLookup === 'taller_35' || normLookup === 'taller-35' || normLookup === 'taller35' || normLookup === 'prod_v5ucpkkkh5k74p' || (rawLookup && normLookup.includes('35'))) {
            return 'Plaza 35 €';
        }
        if (normLookup === 'taller_25' || normLookup === 'taller-25' || normLookup === 'taller25' || normLookup === 'prod_vdy8mi9bz3sqeb' || (rawLookup && normLookup.includes('25'))) {
            return 'Plaza 25 €';
        }
        if (normLookup === 'clase_especial' || normLookup === 'prod_v5ubkuwemre6ig' || (rawLookup && normLookup.includes('20'))) {
            return 'Plaza 20 €';
        }
        if (normLookup === 'prod_vcurmnswezmxrl' || normLookup === 'taller_formacion' || (rawLookup && normLookup.includes('formacion')) || (rawLookup && normLookup.includes('10'))) {
            if (state.workshopPrices.has(`prod:${rawLookup}`)) {
                return `Plaza ${state.workshopPrices.get(`prod:${rawLookup}`)}`;
            }
            if (state.workshopPrices.has(`prod:${normLookup}`)) {
                return `Plaza ${state.workshopPrices.get(`prod:${normLookup}`)}`;
            }
            return 'Plaza 10 €';
        }

        // Si es un producto Stripe conocido en stripe_productos o lookup mapeado
        if (rawLookup) {
            if (state.workshopPrices.has(`prod:${rawLookup}`)) {
                return `Plaza ${state.workshopPrices.get(`prod:${rawLookup}`)}`;
            }
            if (state.workshopPrices.has(`prod:${normLookup}`)) {
                return `Plaza ${state.workshopPrices.get(`prod:${normLookup}`)}`;
            }
            if (state.workshopPrices.has(normLookup)) {
                return `Plaza ${state.workshopPrices.get(normLookup)}`;
            }
            if (state.workshopPrices.has(`lookup:${normLookup}`)) {
                return `Plaza ${state.workshopPrices.get(`lookup:${normLookup}`)}`;
            }
        }

        // 2. Tarifa Stripe configurada en tipos_clases (por su ID o relación)
        if (item.classTypeId && state.workshopPrices.has(`id:${item.classTypeId}`)) {
            return `Plaza ${state.workshopPrices.get(`id:${item.classTypeId}`)}`;
        }

        // 3. Coincidencia por nombre de estilo
        const normName = (item.name || '').toLowerCase().trim();
        if (state.workshopPrices.has(`name:${normName}`)) {
            return `Plaza ${state.workshopPrices.get(`name:${normName}`)}`;
        }
        for (const [key, val] of state.workshopPrices.entries()) {
            if (key.startsWith('name:') && normName.includes(key.slice(5))) {
                return `Plaza ${val}`;
            }
        }
        const match = (item.name || '').match(/(\d{1,3})\s*€/);
        if (match) return `Plaza ${match[1]} €`;

        if (item.classType === 'clase_especial') {
            return 'Plaza 20 €';
        }
        if (state.workshopPrices.has('prod:prod_VDY8mI9bZ3SQeb')) {
            return `Plaza ${state.workshopPrices.get('prod:prod_VDY8mI9bZ3SQeb')}`;
        }
        return 'Plaza 25 €';
    }

    function getEventState(item) {
        const now = Date.now();
        if (item.end.getTime() <= now) {
            return { disabled: true, stateClass: 'is-past', badge: text('finished'), hint: text('finished') };
        }
        const isGrupoMiriam = item.classType === 'consulta_grupal' || (item.name && (item.name.toLowerCase().includes('autoayuda') || (item.name.toLowerCase().includes('grupo') && item.name.toLowerCase().includes('terap'))));
        if (isGrupoMiriam) {
            if (item.complete === true || (Number.isFinite(item.freeSpots) && item.freeSpots <= 0)) {
                return { disabled: true, stateClass: 'is-full gy-calendar__event-badge--occupied', badge: text('calendar_spot_occupied'), hint: text('calendar_spot_occupied') };
            }
            return { disabled: false, stateClass: '', badge: '30 € · Sesión Grupal', hint: 'Reservar Plaza (30 €)' };
        }
        if (item.classType === 'psicologia' || item.classType === 'nutricion' || item.classType === 'consulta') {
            if (item.complete === true || (Number.isFinite(item.freeSpots) && item.freeSpots <= 0)) {
                return { disabled: true, stateClass: 'is-full gy-calendar__event-badge--occupied', badge: text('calendar_spot_occupied'), hint: text('calendar_spot_occupied') };
            }
            return { disabled: false, stateClass: '', badge: text('availableReservation'), hint: text('calendar_book_consultation') };
        }
        if (item.complete === true || (Number.isFinite(item.freeSpots) && item.freeSpots <= 0)) {
            return { disabled: true, stateClass: 'is-full', badge: text('full'), hint: text('full') };
        }
        if (
            item.start.getTime() <= now + bookingCutoffHours() * 60 * 60 * 1000
        ) {
            return { disabled: true, stateClass: 'is-closed', badge: text('closed'), hint: text('closed') };
        }
        if (item.classType === 'clase_especial') {
            return { disabled: false, stateClass: '', badge: 'Clase Especial', hint: 'Bono Especial (20 € / Ilimitado)' };
        }
        if (item.classType === 'taller') {
            return { disabled: false, stateClass: '', badge: 'Taller', hint: resolveWorkshopPriceHint(item) };
        }
        const badge = text('availableReservation');
        return { disabled: false, stateClass: '', badge, hint: text('buy') };
    }

    function teacherUrl(item) {
        const params = new URLSearchParams();
        params.set('cat', item.classType === 'taller' ? 'talleres' : 'yoga');
        params.set('teacher', item.professor.slug);
        return `maestros.html?${params.toString()}#teacher-${encodeURIComponent(item.professor.slug)}`;
    }

    function classActionLabel(item, action) {
        const date = formatDateKey(item.dateKey, { weekday: 'long', day: 'numeric', month: 'long' });
        return text('classAction', {
            action,
            name: item.name,
            date,
            start: formatTime(item.start),
            end: formatTime(item.end)
        });
    }

    function eventCardHtml(item) {
        const status = getEventState(item);
        const focused = state.classId === item.id ? ' is-focused' : '';
        const disabled = status.disabled ? ' disabled' : '';
        const teacher = item.professor.displayName;
        return `
            <article class="gy-calendar-event ${status.stateClass}${focused}" style="--event-color:${escapeHtml(eventColor(item))}" data-calendar-event="${item.id}">
                <button type="button" class="gy-calendar-event__main" data-calendar-class="${item.id}"${disabled}
                    aria-label="${escapeHtml(classActionLabel(item, status.hint))}">
                    <span class="gy-calendar-event__time">
                        <span>${escapeHtml(formatTime(item.start))}–${escapeHtml(formatTime(item.end))}</span>
                        <span class="gy-calendar-event__status">${escapeHtml(status.badge)}</span>
                    </span>
                    <strong class="gy-calendar-event__name">${escapeHtml(item.name)}</strong>
                    <span class="gy-calendar-event__hint">${escapeHtml(status.hint)} →</span>
                </button>
                <a class="gy-calendar-event__teacher" href="${escapeHtml(teacherUrl(item))}"
                    aria-label="${escapeHtml(text('viewTeacher', { teacher }))}">
                    <span>${escapeHtml(teacher)}</span>
                </a>
            </article>
        `;
    }

    function mobileEventHtml(item) {
        const status = getEventState(item);
        const focused = state.classId === item.id ? ' is-focused' : '';
        const disabled = status.disabled ? ' disabled' : '';
        const teacher = item.professor.displayName;
        const actionLabel = status.badge.toLowerCase() === status.hint.toLowerCase()
            ? `${status.badge} →`
            : `${status.badge} · ${status.hint} →`;
        return `
            <article class="gy-calendar__mobile-event ${status.stateClass}${focused}" style="--event-color:${escapeHtml(eventColor(item))}" data-calendar-event="${item.id}">
                <div class="gy-calendar__mobile-time">
                    ${escapeHtml(formatTime(item.start))}
                    <small>${escapeHtml(formatTime(item.end))}</small>
                </div>
                <div class="gy-calendar__mobile-main">
                    <button type="button" class="gy-calendar__mobile-action" data-calendar-class="${item.id}"${disabled}
                        aria-label="${escapeHtml(classActionLabel(item, status.hint))}">
                        <strong>${escapeHtml(item.name)}</strong>
                        <span>${escapeHtml(actionLabel)}</span>
                    </button>
                    <a class="gy-calendar__mobile-teacher" href="${escapeHtml(teacherUrl(item))}"
                        aria-label="${escapeHtml(text('viewTeacher', { teacher }))}">
                        <span>${escapeHtml(teacher)}</span>
                    </a>
                </div>
            </article>
        `;
    }

    function displayDayKeys(classes) {
        const keys = Array.from({ length: WEEK_DAYS_BASE }, (_, index) => addDays(state.weekStart, index));
        const sunday = addDays(state.weekStart, 6);
        if (classes.some(item => item.dateKey === sunday)) keys.push(sunday);
        return keys;
    }

    function renderTable(classes) {
        const days = displayDayKeys(state.classes);
        const today = todayKeyMadrid();
        const timeRows = [...new Set(classes.map(item => item.startMinutes))].sort((a, b) => a - b);

        el.tableHead.innerHTML = `
            <tr>
                <th scope="col">${escapeHtml(text('time'))}</th>
                ${days.map(day => `
                    <th scope="col" class="${day === today ? 'is-today' : ''}">
                        <span class="gy-calendar__table-day">${escapeHtml(formatDateKey(day, { weekday: 'long' }))}</span>
                        <span class="gy-calendar__table-date">${escapeHtml(formatDateKey(day, { day: 'numeric', month: 'short' }))}</span>
                    </th>
                `).join('')}
            </tr>
        `;

        el.tableBody.innerHTML = timeRows.map(minutes => `
            <tr>
                <th scope="row">${escapeHtml(formatMinutes(minutes))}</th>
                ${days.map(day => {
                    const events = classes.filter(item => item.dateKey === day && item.startMinutes === minutes);
                    return `
                        <td class="${day === today ? 'is-today' : ''}">
                            <div class="gy-calendar__cell-stack">${events.map(eventCardHtml).join('')}</div>
                        </td>
                    `;
                }).join('')}
            </tr>
        `).join('');
    }

    function ensureSelectedMobileDay(days, classes) {
        if (state.classId) {
            const targetItem = classes.find(item => item.id === state.classId);
            if (targetItem && days.includes(targetItem.dateKey)) {
                state.selectedDay = targetItem.dateKey;
                return;
            }
        }
        if (days.includes(state.selectedDay)) return;
        const today = todayKeyMadrid();
        if (days.includes(today)) {
            state.selectedDay = today;
            return;
        }
        state.selectedDay = days.find(day => classes.some(item => item.dateKey === day)) || days[0] || state.weekStart;
    }

    function renderMobile(classes) {
        const days = displayDayKeys(state.classes);
        ensureSelectedMobileDay(days, classes);
        const today = todayKeyMadrid();

        el.dayTabs.innerHTML = days.map(day => {
            const count = classes.filter(item => item.dateKey === day).length;
            const selected = day === state.selectedDay;
            return `
                <button type="button" class="gy-calendar__day-tab ${day === today ? 'is-today' : ''}"
                    role="tab" aria-selected="${selected}" data-calendar-day="${day}"
                    aria-controls="calendar-day-agenda">
                    <span>${escapeHtml(formatDateKey(day, { weekday: 'short' }))}</span>
                    <strong>${escapeHtml(formatDateKey(day, { day: 'numeric' }))}</strong>
                    ${count ? '<i aria-hidden="true"></i>' : ''}
                </button>
            `;
        }).join('');

        const dayClasses = classes
            .filter(item => item.dateKey === state.selectedDay)
            .sort((a, b) => a.start - b.start);
        el.dayAgenda.setAttribute(
            'aria-label',
            formatDateKey(state.selectedDay, { weekday: 'long', day: 'numeric', month: 'long' })
        );
        el.dayAgenda.innerHTML = dayClasses.length
            ? dayClasses.map(mobileEventHtml).join('')
            : `<div class="gy-calendar__agenda-empty">${escapeHtml(text('noDayClasses'))}</div>`;
    }

    function syncStaticCopy() {
        document.querySelectorAll('[data-calendar-copy]').forEach(node => {
            const key = node.getAttribute('data-calendar-copy');
            const translation = copy[currentLanguage()]?.[key] || copy.es?.[key];
            if (translation) node.textContent = text(key);
        });
        el.prevWeek?.setAttribute('aria-label', text('previousWeek'));
        el.nextWeek?.setAttribute('aria-label', text('followingWeek'));
        el.dayTabs?.setAttribute('aria-label', currentLanguage() === 'en' ? 'Days of the week' : 'Días de la semana');
    }

    function renderFilters() {
        if (state.mode === 'consultas') {
            const profs = [
                { slug: '', label: text('all'), color: '' },
                { slug: 'miriam', label: 'Miriam Alfaro (Psicología)', color: '#9a83b9' },
                { slug: 'silvia', label: 'Silvia Jaén (Ayurveda)', color: '#68704a' },
                { slug: 'isabel', label: 'Isabel Rodríguez (PNI)', color: '#8f6b2d' }
            ];
            el.styleFilters.innerHTML = profs.map(prof => `
                <button type="button" class="gy-calendar__filter"
                    data-calendar-teacher="${escapeHtml(prof.slug)}"
                    aria-pressed="${state.teacher === prof.slug}"
                    ${prof.color ? `style="--filter-accent:${prof.color}"` : ''}>
                    ${escapeHtml(prof.label)}
                </button>
            `).join('');
            const filterLabel = document.querySelector('.gy-calendar__filter-label');
            if (filterLabel) filterLabel.textContent = text('filterSpecialist');
            el.styleFilters.setAttribute('aria-label', text('filterSpecialist'));
            el.clearFilters.hidden = !(state.style || state.teacher || state.oferta);
            return;
        }

        if (state.mode === 'talleres') {
            const styles = [];
            state.classes.forEach(item => {
                if (item.style && !styles.includes(item.style)) styles.push(item.style);
            });
            if (state.style && !styles.includes(state.style)) styles.unshift(state.style);

            const buttons = [
                { style: '', label: text('all') },
                ...styles.map(style => ({ style, label: styleLabel(style, state.classes) }))
            ];
            el.styleFilters.innerHTML = buttons.map(button => `
                <button type="button" class="gy-calendar__filter"
                    data-calendar-style="${escapeHtml(button.style)}"
                    aria-pressed="${state.style === button.style}">
                    ${escapeHtml(button.label)}
                </button>
            `).join('');
            const filterLabel = document.querySelector('.gy-calendar__filter-label');
            if (filterLabel) filterLabel.textContent = text('filterWorkshop');
            el.styleFilters.setAttribute('aria-label', text('filterWorkshop'));
            el.clearFilters.hidden = !(state.style || state.teacher || state.oferta);
            return;
        }

        // Mode 'clases' and global schedule
        // Catálogo fijo y canónico de prácticas de yoga:
        // Evita filtros dinámicos no deseados y excluye de forma definitiva "Yoga para Hombres"
        const fixedYogaFilters = [
            { style: '', label: text('all') },
            { style: 'yoga-para-todos', label: text('everyone') },
            { style: 'yoga-alineacion', label: text('alignment') },
            { style: 'power-vinyasa', label: text('powerVinyasa') },
            { style: 'yoga-integral-adaptado', label: text('integral') || 'Yoga Integral' },
            { style: 'sesion-introductoria', label: text('introductory') },
            { style: 'ayurveda', label: text('ayurveda') }
        ];

        el.styleFilters.innerHTML = fixedYogaFilters.map(button => {
            let isPressed = false;
            if (button.style === '') {
                isPressed = !state.style;
            } else if (button.style === 'power-vinyasa') {
                isPressed = state.style === 'power-vinyasa' || state.style === 'vinyasa';
            } else if (button.style === 'yoga-alineacion') {
                isPressed = state.style === 'yoga-alineacion' || state.style === 'yoga-para-hombres';
            } else if (button.style === 'yoga-integral-adaptado') {
                isPressed = state.style === 'yoga-integral-adaptado' || state.style === 'yoga-integral';
            } else {
                isPressed = state.style === button.style;
            }

            return `
                <button type="button" class="gy-calendar__filter"
                    data-calendar-style="${escapeHtml(button.style)}"
                    aria-pressed="${isPressed}">
                    ${escapeHtml(button.label)}
                </button>
            `;
        }).join('');
        const filterLabel = document.querySelector('.gy-calendar__filter-label');
        if (filterLabel) filterLabel.textContent = text('filterPractice');
        el.styleFilters.setAttribute('aria-label', text('filterPractice'));
        el.clearFilters.hidden = !(state.style || state.teacher || state.oferta);
    }

    function renderSelectionNote() {
        if (!state.style && !state.teacher && !state.oferta) {
            el.selection.hidden = true;
            el.selection.replaceChildren();
            return;
        }

        const fragments = [];
        if (COMPANION_MODALITY_LABELS[state.oferta]) {
            fragments.push(`🤝 Yoga en Compañía · ${COMPANION_MODALITY_LABELS[state.oferta]}: mostrando únicamente las clases de esta modalidad.`);
        } else if (state.oferta === 'madre_hija') {
            fragments.push('🎁 Oferta Activa: Yoga Madre e Hija (50 años) · Horarios válidos: Lunes y Miércoles 16:15 (Ángel) y Miércoles y Viernes 08:00 (Yanira)');
        } else if (state.oferta === 'yoga') {
            fragments.push('🎁 Bono de Bienvenida Activo: Clases introductorias y gratuitas de Yoga');
        }
        if (state.style) {
            fragments.push(text('selectedStyle', { style: styleLabel(state.style, state.classes) }));
        }
        if (state.teacher) {
            const teacherClass = state.classes.find(item => (
                item.professor.slug === state.teacher
                || String(item.professor.id || '') === state.teacher
            ));
            const teacherName = teacherClass?.professor.displayName
                || (state.teacher === 'miriam' ? 'Miriam Alfaro' : (state.teacher === 'silvia' ? 'Silvia Jaén' : (state.teacher === 'isabel' ? 'Isabel Rodríguez' : state.teacher.replace(/-/g, ' ').replace(/\b\w/g, char => char.toUpperCase()))));
            fragments.push(text('selectedTeacher', { teacher: teacherName }));
        }
        el.selection.textContent = `${fragments.join('. ')}.`;
        el.selection.hidden = false;
    }

    function hideResultViews() {
        el.skeleton.hidden = true;
        el.error.hidden = true;
        el.empty.hidden = true;
        el.desktop.hidden = true;
        el.mobile.hidden = true;
    }

    function syncModeTabState() {
        const tabs = [
            [document.getElementById('calendar-mode-global') || document.getElementById('calendar-mode-todo'), 'todo'],
            [document.getElementById('calendar-mode-clases'), 'clases'],
            [document.getElementById('calendar-mode-consultas'), 'consultas'],
            [document.getElementById('calendar-mode-talleres'), 'talleres'],
        ];
        tabs.forEach(([btn, mode]) => {
            if (!btn) return;
            const selected = mode === 'todo'
                ? (state.mode === 'todo' || state.mode === 'global')
                : state.mode === mode;
            btn.classList.toggle('active', selected);
            btn.setAttribute('aria-selected', selected ? 'true' : 'false');
            btn.tabIndex = selected ? 0 : -1;
        });
    }

    function render() {
        if (!state.initialized) return;
        syncStaticCopy();
        syncModeTabState();
        el.weekRange.textContent = weekRangeLabel(state.weekStart);
        if (el.prevWeek) {
            const atSeasonStart = state.weekStart <= SEASON_START_WEEK;
            el.prevWeek.disabled = atSeasonStart;
            el.prevWeek.classList.toggle('gy-calendar__nav-button--disabled', atSeasonStart);
        }
        renderFilters();
        renderSelectionNote();
        hideResultViews();

        if (state.loading && !state.classes.length) {
            el.status.textContent = text('loading');
            el.skeleton.hidden = false;
            return;
        }

        if (state.error && !state.classes.length) {
            el.status.textContent = '';
            el.error.hidden = false;
            return;
        }

        const classes = filteredClasses();
        const staleSuffix = state.error ? ` · ${text('staleData')}` : '';
        const refreshedAt = state.lastUpdated
            ? new Intl.DateTimeFormat(locale(), {
                timeZone: TIME_ZONE,
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            }).format(state.lastUpdated)
            : '';
        const countCopy = classes.length === 1
            ? text('loadedOne')
            : text('loadedMany', { count: classes.length });
        el.status.textContent = `${refreshedAt
            ? `${countCopy} · ${text('refreshed', { time: refreshedAt })}`
            : countCopy}${staleSuffix}`;

        if (!classes.length) {
            const hasFilter = Boolean(state.style || state.teacher);
            el.emptyTitleEl = el.emptyTitleEl || el.empty.querySelector('h3');
            el.emptyTitleEl.textContent = hasFilter ? text('emptyTitleFiltered') : text('emptyTitle');
            el.emptyCopy.textContent = hasFilter ? text('emptyFiltered') : text('emptyText');
            const emptyClearBtn = document.getElementById('calendar-empty-clear');
            if (emptyClearBtn) {
                emptyClearBtn.hidden = !hasFilter;
                emptyClearBtn.onclick = () => el.clearFilters?.click();
            }
            el.emptyNext.textContent = hasFilter ? text('emptyClearAll') : text('nextWeek');
            el.emptyNext.onclick = () => {
                if (hasFilter) {
                    state.style = '';
                    state.teacher = '';
                    state.oferta = '';
                    state.classId = null;
                    updateUrl('replace');
                    renderFilters();
                }
                navigateWeek(7);
            };
            el.empty.hidden = false;
            return;
        }

        el.desktop.hidden = false;
        el.mobile.hidden = false;
        renderTable(classes);
        renderMobile(classes);

        if (state.classId) {
            requestAnimationFrame(() => {
                const focused = el.panel.querySelector(`[data-calendar-event="${state.classId}"]`);
                focused?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
            });
        }
    }

    async function loadTypeColors() {
        if (state.typeColorsLoaded || !state.client) return;
        try {
            const [typesRes, prodsRes] = await Promise.all([
                state.client
                    .from('tipos_clases')
                    .select('id,nombre,color,activo,stripe_product_id')
                    .eq('activo', true)
                    .order('orden'),
                state.client
                    .from('stripe_productos')
                    .select('id,nombre,precio_formateado,unit_amount')
                    .eq('activo', true)
            ]);

            const data = typesRes?.data || [];
            const prods = prodsRes?.data || [];
            const prodsById = new Map();
            prods.forEach(p => {
                if (p.id) prodsById.set(p.id, p);
            });

            state.typeColors.clear();
            state.workshopPrices.clear();

            // Mapear lookup keys estándar de talleres y eventos
            state.workshopPrices.set('taller_35', '35 €');
            state.workshopPrices.set('lookup:taller_35', '35 €');
            state.workshopPrices.set('taller_25', '25 €');
            state.workshopPrices.set('lookup:taller_25', '25 €');
            state.workshopPrices.set('taller_intro_power_vinyasa', '25 €');
            state.workshopPrices.set('lookup:taller_intro_power_vinyasa', '25 €');
            state.workshopPrices.set('clase_especial', '20 €');
            state.workshopPrices.set('lookup:clase_especial', '20 €');
            state.workshopPrices.set('prod_VcUrMnsweZMxrl', '10 €');
            state.workshopPrices.set('prod:prod_vcurmnswezmxrl', '10 €');
            state.workshopPrices.set('lookup:prod_VcUrMnsweZMxrl', '10 €');
            state.workshopPrices.set('taller_formacion', '10 €');

            data.forEach(type => {
                const color = normaliseColor(type.color);
                const typeId = safePositiveInteger(type.id);
                if (color) {
                    if (typeId) state.typeColors.set(`id:${typeId}`, color);
                    state.typeColors.set(`style:${canonicalStyle(type.nombre)}`, color);
                }
                if (type.stripe_product_id && prodsById.has(type.stripe_product_id)) {
                    const prod = prodsById.get(type.stripe_product_id);
                    const formatted = prod.unit_amount ? `${Math.round(prod.unit_amount / 100)} €` : (prod.precio_formateado ? String(prod.precio_formateado).replace(',00', '').trim() : null);
                    if (formatted) {
                        if (typeId) state.workshopPrices.set(`id:${typeId}`, formatted);
                        state.workshopPrices.set(`name:${(type.nombre || '').toLowerCase().trim()}`, formatted);
                    }
                }
            });

            prods.forEach(p => {
                const formatted = p.unit_amount ? `${Math.round(p.unit_amount / 100)} €` : (p.precio_formateado ? String(p.precio_formateado).replace(',00', '').trim() : null);
                if (formatted) {
                    state.workshopPrices.set(`prod:${p.id}`, formatted);
                    state.workshopPrices.set(`prod:${p.id.toLowerCase()}`, formatted);
                    state.workshopPrices.set(p.id, formatted);
                    state.workshopPrices.set(p.id.toLowerCase(), formatted);
                    state.workshopPrices.set(`name:${(p.nombre || '').toLowerCase().trim()}`, formatted);
                }
            });
        } catch (error) {
            console.warn('No se pudieron cargar los colores públicos y precios del horario:', error?.message || error);
        } finally {
            state.typeColorsLoaded = true;
        }
    }

    function broadUtcBounds(weekStart) {
        const start = new Date(`${addDays(weekStart, -1)}T00:00:00Z`);
        const end = new Date(`${addDays(weekStart, 8)}T00:00:00Z`);
        return { start: start.toISOString(), end: end.toISOString() };
    }

    async function enrichWithSecondTeachers(rawRows) {
        if (!rawRows || !rawRows.length || !state.client) return rawRows;
        const ids = [...new Set(rawRows.map(r => safePositiveInteger(r?.profesor2_id)).filter(Boolean))];
        if (!ids.length) return rawRows;
        try {
            const { data: profs, error } = await state.client
                .from('profesionales')
                .select('id, nombre, apellidos, color')
                .in('id', ids);
            if (!error && Array.isArray(profs)) {
                const map = new Map(profs.map(p => [Number(p.id), p]));
                rawRows.forEach(r => {
                    const p2 = map.get(Number(r.profesor2_id));
                    if (p2) r.profesor2 = p2;
                });
            }
        } catch (e) {
            console.warn('No se pudieron cargar los co-profesores:', e?.message || e);
        }
        return rawRows;
    }

    async function fetchDirectWeek(weekStart, targetMode) {
        const bounds = broadUtcBounds(weekStart);
        let query = state.client
            .from('clases')
            .select(DIRECT_SELECT)
            .eq('activa', true)
            .gte('fecha_inicio', bounds.start)
            .lt('fecha_inicio', bounds.end)
            .order('fecha_inicio')
            .limit(300);

        if (targetMode === 'talleres') {
            query = query.or('tipo_clase.eq.taller,tipo_clase.eq.especial,tipo_clase.eq.clase_especial,es_especial.eq.true');
        } else if (targetMode === 'clases') {
            query = query.or('tipo_clase.eq.yoga,tipo_clase.eq.clase_especial,tipo_clase.eq.taller,tipo_clase.is.null,es_especial.eq.true,es_especial.eq.false,nombre.ilike.%introductor%,nombre.ilike.%abierta%,nombre.ilike.%bienvenida%,es_gratuita.eq.true');
        }

        const { data, error } = await query;
        if (error) throw error;
        await enrichWithSecondTeachers(data);
        const mapped = (data || [])
            .map(row => normalizeClassRow(row, false))
            .filter(Boolean)
            .filter(item => item.dateKey >= weekStart && item.dateKey < addDays(weekStart, 7));

        let filtered = [];
        if (targetMode === 'talleres') {
            filtered = mapped.filter(item => item.classType === 'taller' || item.classType === 'especial' || item.classType === 'clase_especial' || item.isSpecial);
        } else if (targetMode === 'clases') {
            // targetMode === 'clases': muestra clases de yoga regulares, clases especiales, talleres y sesiones introductorias (excluye consultas individuales regulares)
            filtered = mapped.filter(item => (item.isFree || item.style === 'sesion-introductoria' || /introductor|bienvenida|abierta/i.test(item.name || '')) || (item.classType !== 'psicologia' && item.classType !== 'nutricion' && item.classType !== 'consulta' && item.classType !== 'consulta_grupal'));
        } else {
            filtered = mapped;
        }

        const ids = filtered.map(item => item.id);
        if (ids.length > 0) {
            try {
                // RLS oculta las reservas ajenas (anon/alumno solo ven las suyas),
                // así que el aforo real se pide a la RPC obtener_ocupacion_clases.
                let occupiedMap = null;
                const { data: occRows, error: occError } = await state.client
                    .rpc('obtener_ocupacion_clases', { p_clase_ids: ids });
                if (!occError) {
                    occupiedMap = {};
                    (occRows || []).forEach(r => {
                        occupiedMap[r.clase_id] = Number(r.ocupadas) || 0;
                    });
                } else {
                    const { data: reservas } = await state.client
                        .from('reservas_yoga')
                        .select('clase_id')
                        .in('clase_id', ids)
                        .eq('estado', 'confirmada');
                    occupiedMap = {};
                    (reservas || []).forEach(r => {
                        occupiedMap[r.clase_id] = (occupiedMap[r.clase_id] || 0) + 1;
                    });
                }

                filtered.forEach(item => {
                    const occ = occupiedMap[item.id] || 0;
                    item.occupied = occ;
                    item.freeSpots = Math.max(0, item.capacity - occ);
                    item.complete = item.freeSpots <= 0;
                });
            } catch (e) {
                console.warn('No se pudo calcular la ocupación exacta en fetchDirectWeek:', e);
            }
        }

        return filtered;
    }

    async function enrichWithStripeLookup(rawRows) {
        if (!rawRows || !rawRows.length || !state.client) return rawRows;
        const ids = rawRows.map(r => safePositiveInteger(r?.id)).filter(Boolean);
        if (!ids.length) return rawRows;
        try {
            const { data: extras, error } = await state.client
                .from('clases')
                .select('id, stripe_lookup_key, metodo_pago')
                .in('id', ids);
            if (!error && Array.isArray(extras)) {
                const map = new Map(extras.map(e => [e.id, e]));
                rawRows.forEach(r => {
                    const extra = map.get(r.id);
                    if (extra) {
                        if (extra.stripe_lookup_key) r.stripe_lookup_key = extra.stripe_lookup_key;
                        if (extra.metodo_pago) r.metodo_pago = extra.metodo_pago;
                    }
                });
            }
        } catch (e) {
            console.warn('No se pudieron enriquecer las tarifas Stripe de las clases:', e?.message || e);
        }
        return rawRows;
    }

    async function fetchWeekData(weekStart) {
        if (state.mode === 'todo' || state.mode === 'global') {
            const [yogaAndWorkshops, consultations] = await Promise.all([
                (async () => {
                    if (state.rpcAvailable !== false) {
                        const { data, error } = await state.client.rpc('get_public_weekly_schedule', {
                            p_week_start: weekStart
                        });
                        if (!error && Array.isArray(data)) {
                            state.rpcAvailable = true;
                            await enrichWithStripeLookup(data);
                            return data
                                .map(row => normalizeClassRow(row, true))
                                .filter(Boolean)
                                .filter(item => item.classType !== 'psicologia' && item.classType !== 'nutricion' && item.classType !== 'consulta' && item.classType !== 'consulta_grupal');
                        }
                    }
                    return await fetchDirectWeek(weekStart, 'clases');
                })(),
                (async () => {
                    const savedMode = state.mode;
                    state.mode = 'consultas';
                    const res = await fetchWeekData(weekStart);
                    state.mode = savedMode;
                    return res.classes || [];
                })()
            ]);

            // Deduplicación estricta por ID: garantiza que ninguna clase o consulta se duplique
            const uniqueMap = new Map();
            [...(yogaAndWorkshops || []), ...(consultations || [])].forEach(item => {
                if (item && item.id && !uniqueMap.has(item.id)) {
                    uniqueMap.set(item.id, item);
                }
            });
            const merged = Array.from(uniqueMap.values())
                .sort((a, b) => a.start.getTime() - b.start.getTime());
            return { exactAvailability: true, classes: merged };
        }

        if (state.mode === 'consultas') {
            const bounds = broadUtcBounds(weekStart);
            const [clasesRes, professionalsRes] = await Promise.all([
                state.client
                    .from('clases')
                    .select(DIRECT_SELECT)
                    .eq('activa', true)
                    .eq('profesionales.visible_publico', true)
                    .gte('fecha_inicio', bounds.start)
                    .lt('fecha_inicio', bounds.end)
                    .order('fecha_inicio')
                    .limit(500),
                state.client
                    .from('profesionales')
                    .select('id, nombre, apellidos, color, visible_publico')
                    .eq('visible_publico', true)
            ]);

            if (clasesRes.error) throw clasesRes.error;
            if (professionalsRes.error) throw professionalsRes.error;

            await enrichWithSecondTeachers(clasesRes.data);
            const rawWeekClasses = (clasesRes.data || [])
                .map(row => normalizeClassRow(row, false))
                .filter(Boolean)
                .filter(item => item.dateKey >= weekStart && item.dateKey < addDays(weekStart, 7));

            // STRICT FILTER: Only consultation classes from DB (psychology / nutrition / consultations)
            const dbClases = rawWeekClasses.filter(c =>
                (c.classType === 'psicologia' || c.classType === 'nutricion' || c.classType === 'consulta' || c.classType === 'consulta_grupal')
                && isCanonicalConsultationClass(c)
            );

            if (dbClases.length > 0) {
                const ids = dbClases.map(c => c.id);
                const mapReservas = {};
                // RLS oculta las reservas ajenas: el aforo real se pide a la RPC
                // obtener_ocupacion_clases (también cuenta psicología/nutrición).
                const { data: occRows, error: occError } = await state.client
                    .rpc('obtener_ocupacion_clases', { p_clase_ids: ids });
                if (!occError) {
                    (occRows || []).forEach(r => {
                        mapReservas[r.clase_id] = Number(r.ocupadas) || 0;
                    });
                } else {
                    const [resPsico, resNutri] = await Promise.all([
                        state.client.from('reservas_psicologia').select('clase_id,estado').in('clase_id', ids),
                        state.client.from('reservas_nutricion').select('clase_id,estado').in('clase_id', ids)
                    ]);
                    [...(resPsico.data || []), ...(resNutri.data || [])].forEach(r => {
                        if (r.estado === 'confirmada') {
                            mapReservas[r.clase_id] = (mapReservas[r.clase_id] || 0) + 1;
                        }
                    });
                }

                dbClases.forEach(item => {
                    const occupied = mapReservas[item.id] || 0;
                    item.occupied = occupied;
                    item.freeSpots = Math.max(0, item.capacity - occupied);
                    item.complete = item.freeSpots <= 0;
                });
            }

            const professionalsData = professionalsRes.data || [];
            const selectedProf = professionalsData.find(prof => {
                const slug = normalizeTeacherParam(root.GENTeacherProfiles?.getSlug?.(prof) || `${prof.nombre || ''} ${prof.apellidos || ''}`);
                return slug === state.teacher || String(prof.id) === state.teacher;
            });

            let virtualIdCounter = 9000000;
            const generatedSlots = [];
            const profsToGenerate = selectedProf ? [selectedProf] : professionalsData.filter(p => {
                const slug = teacherSlug(p);
                return ['miriam', 'silvia', 'isabel'].includes(slug);
            });

            profsToGenerate.forEach(prof => {
                const profSlug = teacherSlug(prof);
                const slotType = (profSlug === 'miriam' || profSlug === 'isabel') ? 'psicologia' : 'nutricion';
                const displayName = `${prof.nombre || ''} ${prof.apellidos || ''}`.trim();
                const profColor = prof.color || knownTeacherColors[profSlug] || '#d96542';

                for (let dayIdx = 0; dayIdx < 6; dayIdx++) {
                    const dateKey = addDays(weekStart, dayIdx);
                    if (dateKey < '2026-09-01') continue;
                    const slotStarts = consultationStartMinutesFor(prof, dateKey);

                    slotStarts.forEach(startMinutes => {
                        const existsInDb = dbClases.some(c =>
                            c.dateKey === dateKey &&
                            c.startMinutes === startMinutes &&
                            c.professor.id === prof.id
                        );

                        if (!existsInDb) {
                            const durationMinutes = consultationDurationMinutesFor(prof);
                            const slotEndMinutes = startMinutes + durationMinutes;

                            const hasTeacherClassOverlap = rawWeekClasses.some(c => {
                                if (c.professor.id !== prof.id || c.dateKey !== dateKey) return false;
                                const cStart = c.startMinutes;
                                const cEnd = c.startMinutes + (c.durationMinutes || 60);
                                return (startMinutes < cEnd && slotEndMinutes > cStart);
                            });

                            if (!hasTeacherClassOverlap) {
                                const startHour = Math.floor(startMinutes / 60);
                                const startMinute = startMinutes % 60;
                                const startStr = `${dateKey}T${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')}:00`;
                                const start = new Date(startStr);
                                const end = new Date(start.getTime() + durationMinutes * 60_000);
                                const name = profSlug === 'isabel' ? 'Consulta PNI / Psicología' : (profSlug === 'silvia' ? 'Consulta Ayurveda' : 'Consulta Psicología');

                                generatedSlots.push({
                                    id: ++virtualIdCounter,
                                    name,
                                    start,
                                    end,
                                    dateKey,
                                    startMinutes,
                                    durationMinutes,
                                    capacity: 1,
                                    occupied: 0,
                                    freeSpots: 1,
                                    complete: false,
                                    professor: {
                                        id: prof.id,
                                        nombre: prof.nombre || '',
                                        apellidos: prof.apellidos || '',
                                        color: profColor,
                                        slug: profSlug,
                                        displayName
                                    },
                                    classType: slotType,
                                    classTypeId: null,
                                    style: canonicalStyle(name),
                                    isVirtual: true
                                });
                            }
                        }
                    });
                }
            });

            // Todas las consultas en el horario público y de alumnos provienen de la base de datos real (dbClases),
            // con el mismo criterio canónico que las clases de Yoga y Talleres: al eliminarse en el panel de administración,
            // desaparecen de inmediato y de forma definitiva de la vista pública.
            const uniqueConsultations = new Map();
            dbClases.forEach(c => {
                if (c && c.id && !uniqueConsultations.has(c.id)) {
                    uniqueConsultations.set(c.id, c);
                }
            });
            const allSlots = Array.from(uniqueConsultations.values());
            return { exactAvailability: true, classes: allSlots };
        }

        if (state.mode === 'talleres') {
            if (state.rpcAvailable !== false) {
                const { data, error } = await state.client.rpc('get_public_weekly_schedule', {
                    p_week_start: weekStart
                });

                if (!error && Array.isArray(data)) {
                    state.rpcAvailable = true;
                    await enrichWithStripeLookup(data);
                    return {
                        exactAvailability: true,
                        classes: data
                            .map(row => normalizeClassRow(row, true))
                            .filter(Boolean)
                            .filter(c => c.classType === 'taller' || c.classType === 'especial' || c.classType === 'clase_especial' || c.isSpecial)
                    };
                }

                const missingFunction = error?.code === 'PGRST202'
                    || error?.code === '42883'
                    || /get_public_weekly_schedule|schema cache/i.test(String(error?.message || ''));
                if (missingFunction) state.rpcAvailable = false;
            }

            return {
                exactAvailability: false,
                classes: await fetchDirectWeek(weekStart, 'talleres')
            };
        }

        // Regular yoga classes mode ('clases')
        if (state.rpcAvailable !== false) {
            const { data, error } = await state.client.rpc('get_public_weekly_schedule', {
                p_week_start: weekStart
            });

            if (!error && Array.isArray(data)) {
                state.rpcAvailable = true;
                await enrichWithStripeLookup(data);
                return {
                    exactAvailability: true,
                    classes: data
                        .map(row => normalizeClassRow(row, true))
                        .filter(Boolean)
                        .filter(item => item.classType !== 'psicologia' && item.classType !== 'nutricion' && item.classType !== 'consulta' && item.classType !== 'consulta_grupal')
                };
            }

            const missingFunction = error?.code === 'PGRST202'
                || error?.code === '42883'
                || /get_public_weekly_schedule|schema cache/i.test(String(error?.message || ''));
            if (missingFunction) state.rpcAvailable = false;
        }

        return {
            exactAvailability: false,
            classes: await fetchDirectWeek(weekStart, 'clases')
        };
    }

    async function loadWeek(options = {}) {
        if (!state.client || !state.open) return;
        const silent = options.silent === true && state.classes.length > 0;
        const requestId = ++state.requestSerial;
        state.error = null;
        if (!silent) {
            state.loading = true;
            // Carga no silenciosa: se vacían las clases de la semana anterior para que render()
            // pinte el esqueleto de carga en lugar de un "0 clases publicadas" fugaz.
            state.classes = [];
        }
        render();

        try {
            const [result] = await Promise.all([
                fetchWeekData(state.weekStart),
                loadTypeColors()
            ]);
            if (requestId !== state.requestSerial || !state.open) return;

            const uniqueStateMap = new Map();
            (result.classes || []).forEach(item => {
                if (item && item.id && !uniqueStateMap.has(item.id)) {
                    uniqueStateMap.set(item.id, item);
                }
            });
            state.classes = Array.from(uniqueStateMap.values()).sort((a, b) => a.start - b.start || a.id - b.id);
            state.availabilityExact = result.exactAvailability;
            state.loading = false;
            state.error = null;
            state.lastUpdated = new Date();
            state.dirty = false;
            render();
        } catch (error) {
            if (requestId !== state.requestSerial || !state.open) return;
            console.error('No se pudo cargar el calendario público:', error);
            state.loading = false;
            state.error = error;
            if (!silent || !state.classes.length) state.classes = [];
            render();
        }
    }

    function parseUrlState() {
        const url = new URL(root.location.href);
        const modeParam = url.searchParams.get('mode');
        if (modeParam === 'todo' || modeParam === 'global' || modeParam === 'consultas' || modeParam === 'talleres' || modeParam === 'clases') {
            state.mode = modeParam === 'global' ? 'todo' : modeParam;
        }
        const ofertaParam = (url.searchParams.get('oferta') || url.searchParams.get('promo') || url.searchParams.get('filter') || url.searchParams.get('filtro') || '').toLowerCase().trim();
        const companionModality = normalizeCompanionModality(ofertaParam);
        if (companionModality) {
            // Yoga en Compañía: calendario filtrado SOLO por esa modalidad
            state.oferta = companionModality;
            state.mode = 'clases';
        } else if (['madre_hija', 'compania', '50_anos', '50', 'madre-e-hija', 'madre'].includes(ofertaParam)) {
            state.oferta = 'madre_hija';
            state.mode = 'clases';
        } else if (['yoga', 'bienvenida', 'gratis', 'intro', 'introductoria'].includes(ofertaParam)) {
            state.oferta = 'yoga';
            state.mode = 'clases';
        } else if (['pni', 'isabel'].includes(ofertaParam)) {
            state.mode = 'consultas';
            state.teacher = 'isabel';
            state.oferta = '';
        } else if (['psicologia', 'miriam'].includes(ofertaParam)) {
            state.mode = 'consultas';
            state.teacher = 'miriam';
            state.oferta = '';
        } else {
            state.oferta = '';
        }
        const rawWeek = (url.searchParams.get('week') || url.searchParams.get('semana') || '').trim();
        const week = validDateKey(rawWeek);
        const classId = safePositiveInteger(url.searchParams.get('class') || url.searchParams.get('clase'));
        const teacher = normalizeTeacherParam(url.searchParams.get('teacher') || url.searchParams.get('profesional') || url.searchParams.get('profesor') || '');
        const rawStyle = url.searchParams.get('style') || url.searchParams.get('type') || url.searchParams.get('tipo') || url.searchParams.get('clase_tipo') || '';
        let style = canonicalStyle(rawStyle);

        if ((style === 'taller' || /taller|especial/i.test(rawStyle)) && !modeParam) {
            state.mode = 'talleres';
            style = '';
        }

        const currentWeekMonday = defaultWeekStart();
        const isCurrentKeyword = ['actual', 'current', 'hoy', 'today', 'now', 'semana-actual'].includes(rawWeek.toLowerCase());

        if (isCurrentKeyword) {
            state.weekStart = currentWeekMonday;
            state.explicitWeek = false;
        } else if (week) {
            const requestedMonday = mondayFor(week);
            // Si el enlace apunta a una semana del pasado (p. ej. enlace antiguo guardado en Linktree o compartido en WhatsApp)
            // y no es para una clase concreta, redirigir automáticamente a la semana actual en curso.
            if (requestedMonday < currentWeekMonday && !classId) {
                state.weekStart = currentWeekMonday;
                state.explicitWeek = false;
            } else {
                state.weekStart = requestedMonday < SEASON_START_WEEK ? SEASON_START_WEEK : requestedMonday;
                state.explicitWeek = true;
            }
        } else {
            state.weekStart = currentWeekMonday;
            state.explicitWeek = false;
        }
        state.classId = classId;
        state.teacher = teacher;
        state.style = style;
        state.targetResolved = !(classId || ((teacher || style || state.oferta) && !week));
    }

    async function fetchTargetClass(classId) {
        const { data, error } = await state.client
            .from('clases')
            .select(DIRECT_SELECT)
            .eq('id', classId)
            .eq('activa', true)
            .maybeSingle();
        if (error) throw error;
        await enrichWithSecondTeachers([data].filter(Boolean));
        return data ? normalizeClassRow(data, false) : null;
    }

    async function findNextMatchingClass() {
        const now = Date.now();
        const baseStartDate = state.mode === 'consultas' ? '2026-09-01' : SEASON_START_DATE;
        const seasonTime = new Date(`${baseStartDate}T00:00:00+02:00`).getTime();
        const start = new Date(Math.max(now, Number.isFinite(seasonTime) ? seasonTime : now));
        const end = new Date(start.getTime() + MAX_DEEP_LINK_DAYS * 24 * 60 * 60 * 1000);
        let query = state.client
            .from('clases')
            .select(DIRECT_SELECT)
            .eq('activa', true);

        if (state.mode === 'consultas') {
            query = query.eq('profesionales.visible_publico', true);
        }

        query = query
            .gte('fecha_inicio', start.toISOString())
            .lt('fecha_inicio', end.toISOString())
            .order('fecha_inicio')
            .limit(300);

        if (state.mode === 'talleres') {
            query = query.or('tipo_clase.eq.taller,tipo_clase.eq.especial,tipo_clase.eq.clase_especial,es_especial.eq.true');
        } else if (state.mode === 'clases') {
            query = query.or('tipo_clase.eq.yoga,tipo_clase.eq.clase_especial,tipo_clase.eq.taller,tipo_clase.is.null,es_especial.eq.true,es_especial.eq.false');
        }

        const { data, error } = await query;
        if (error) throw error;
        await enrichWithSecondTeachers(data);
        return (data || [])
            .map(row => normalizeClassRow(row, false))
            .filter(Boolean)
            .filter(c => {
                if (state.mode === 'talleres') return c.classType === 'taller' || c.classType === 'especial' || c.classType === 'clase_especial' || c.isSpecial;
                return true;
            })
            .find(classMatchesFilters) || null;
    }

    async function resolveTargetIfNeeded() {
        if (state.targetResolved || !state.client) return;
        try {
            let target = null;
            if (state.classId) {
                target = await fetchTargetClass(state.classId);
                if (!target) state.classId = null;
            }
            if (!target && !state.explicitWeek && (state.mode === 'talleres' || state.teacher || state.style)) {
                target = await findNextMatchingClass();
                if (target && (state.classId || state.teacher || state.style)) state.classId = target.id;
            }
            if (target) {
                state.weekStart = mondayFor(target.dateKey);
                state.selectedDay = target.dateKey;
                if (target.classType === 'taller' || target.classType === 'especial' || target.classType === 'clase_especial' || target.isSpecial) {
                    if (state.mode !== 'consultas') {
                        state.mode = 'talleres';
                    }
                } else if (target.classType === 'psicologia' || target.classType === 'nutricion' || target.classType === 'consulta' || target.classType === 'consulta_grupal') {
                    state.mode = 'consultas';
                }
            }
            if (state.weekStart < SEASON_START_WEEK) state.weekStart = SEASON_START_WEEK;
        } catch (error) {
            console.warn('No se pudo resolver el enlace directo del calendario:', error?.message || error);
        } finally {
            state.targetResolved = true;
        }
    }

    function updateUrl(mode) {
        const url = new URL(root.location.href);
        url.hash = CALENDAR_HASH;
        if (state.mode && state.mode !== 'clases') {
            url.searchParams.set('mode', state.mode);
        } else {
            url.searchParams.delete('mode');
        }
        // Solo fijar ?week= si el usuario está viendo una semana distinta de la actual.
        // Así, al compartir o copiar el enlace desde el navegador, siempre se comparte
        // el link genérico que lleva dinámicamente a la semana en curso.
        if (state.weekStart && state.weekStart !== defaultWeekStart()) {
            url.searchParams.set('week', state.weekStart);
        } else {
            url.searchParams.delete('week');
        }
        url.searchParams.delete('semana');
        if (state.style) url.searchParams.set('style', state.style);
        else url.searchParams.delete('style');
        url.searchParams.delete('type');
        if (state.teacher) url.searchParams.set('teacher', state.teacher);
        else url.searchParams.delete('teacher');
        if (state.classId) url.searchParams.set('class', String(state.classId));
        else url.searchParams.delete('class');
        url.searchParams.delete('clase');

        if (mode === 'push') {
            root.history.pushState({ genPublicCalendar: true }, '', url);
            state.historyPushed = true;
        } else if (mode === 'replace') {
            root.history.replaceState({ genPublicCalendar: true }, '', url);
        }
    }

    function clearCalendarUrl() {
        const url = new URL(root.location.href);
        ['mode', 'week', 'semana', 'style', 'type', 'teacher', 'class', 'clase'].forEach(key => url.searchParams.delete(key));
        url.hash = '';
        root.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }

    function shouldAutoOpenFromUrl() {
        const url = new URL(root.location.href);
        return isCalendarHash(url.hash)
            || ['mode', 'week', 'semana', 'style', 'type', 'tipo', 'teacher', 'profesional', 'profesor', 'class', 'clase', 'oferta', 'promo', 'filter', 'filtro'].some(key => url.searchParams.has(key));
    }

    function startPolling() {
        clearInterval(state.pollingTimer);
        state.pollingTimer = setInterval(() => {
            if (state.open && document.visibilityState === 'visible') loadWeek({ silent: true });
        }, REFRESH_INTERVAL_MS);
    }

    function stopPolling() {
        clearInterval(state.pollingTimer);
        state.pollingTimer = null;
        clearTimeout(state.networkTimer);
        state.networkTimer = null;
    }

    function setBackgroundInert(enabled) {
        if (enabled) {
            const newSiblings = [...document.body.children]
                .filter(node => node !== el.panel && node instanceof HTMLElement && !node.hasAttribute('inert'));
            newSiblings.forEach(node => node.setAttribute('inert', ''));
            state.inertSiblings.push(...newSiblings);
            return;
        }
        state.inertSiblings.forEach(node => node.removeAttribute('inert'));
        state.inertSiblings = [];
    }

    function applyOpenOptions(options) {
        if (Object.prototype.hasOwnProperty.call(options, 'mode')) {
            state.mode = (options.mode === 'todo' || options.mode === 'global' || options.mode === 'consultas' || options.mode === 'talleres') ? (options.mode === 'global' ? 'todo' : options.mode) : 'clases';
        }
        if (Object.prototype.hasOwnProperty.call(options, 'oferta')) {
            const ofKey = String(options.oferta || '').toLowerCase().trim();
            const companionModality = normalizeCompanionModality(ofKey);
            if (companionModality) {
                // Yoga en Compañía: calendario filtrado SOLO por esa modalidad
                state.oferta = companionModality;
                state.mode = 'clases';
            } else if (['madre_hija', 'compania', '50_anos', '50', 'madre-e-hija', 'madre'].includes(ofKey)) {
                state.oferta = 'madre_hija';
                state.mode = 'clases';
            } else if (['yoga', 'bienvenida', 'gratis', 'intro', 'introductoria'].includes(ofKey)) {
                state.oferta = 'yoga';
                state.mode = 'clases';
                state.style = 'sesion-introductoria';
            } else if (['pni', 'isabel'].includes(ofKey)) {
                state.mode = 'consultas';
                state.teacher = 'isabel';
                state.oferta = '';
            } else if (['psicologia', 'miriam'].includes(ofKey)) {
                state.mode = 'consultas';
                state.teacher = 'miriam';
                state.oferta = '';
            } else {
                state.oferta = '';
            }
        }
        if (Object.prototype.hasOwnProperty.call(options, 'teacher') || Object.prototype.hasOwnProperty.call(options, 'profesional') || Object.prototype.hasOwnProperty.call(options, 'profesor')) {
            state.teacher = normalizeTeacherParam(options.teacher || options.profesional || options.profesor);
        }
        if (Object.prototype.hasOwnProperty.call(options, 'style') || Object.prototype.hasOwnProperty.call(options, 'tipo') || Object.prototype.hasOwnProperty.call(options, 'type')) {
            const raw = options.style || options.tipo || options.type;
            const parsed = canonicalStyle(raw);
            const hasMode = Object.prototype.hasOwnProperty.call(options, 'mode');
            if ((parsed === 'taller' || /taller|especial/i.test(String(raw))) && !hasMode) {
                state.mode = 'talleres';
                state.style = '';
            } else {
                state.style = parsed;
                // Una tarjeta de estilo es siempre contexto yoga: no heredar modo/profe
                // de una apertura anterior (p. ej. consultas de Miriam).
                const hasTeacher = Object.prototype.hasOwnProperty.call(options, 'teacher') || Object.prototype.hasOwnProperty.call(options, 'profesional') || Object.prototype.hasOwnProperty.call(options, 'profesor');
                if (!hasMode && !hasTeacher) {
                    state.mode = 'clases';
                    state.teacher = '';
                }
            }
        }
        if (Object.prototype.hasOwnProperty.call(options, 'classId')) {
            state.classId = safePositiveInteger(options.classId);
        }
        if (Object.prototype.hasOwnProperty.call(options, 'week') || Object.prototype.hasOwnProperty.call(options, 'semana')) {
            const raw = String(options.week || options.semana || '').trim();
            if (['actual', 'current', 'hoy', 'today', 'now', 'semana-actual'].includes(raw.toLowerCase())) {
                state.weekStart = defaultWeekStart();
                state.explicitWeek = false;
            } else {
                const valid = validDateKey(raw);
                if (valid) {
                    const mon = mondayFor(valid);
                    state.weekStart = mon < defaultWeekStart() && !options.classId ? defaultWeekStart() : mon;
                    state.explicitWeek = state.weekStart !== defaultWeekStart();
                }
            }
        }
    }

    async function open(options = {}) {
        if (!state.initialized) {
            state.pendingOpenOptions = options;
            return;
        }

        applyOpenOptions(options);
        const wasOpen = state.open;
        state.open = true;
        state.lastFocus = wasOpen ? state.lastFocus : document.activeElement;
        el.panel.hidden = false;
        el.panel.removeAttribute('aria-hidden');
        document.body.classList.add('gy-calendar-open');
        setBackgroundInert(true);
        startPolling();
        await resolveTargetIfNeeded();
        // historyMode 'none': la URL ya refleja el calendario (apertura por enlace
        // directo o popstate), así que no se apila una entrada duplicada en el
        // historial; con replace el botón «Clases»/«Ver sesiones» cierra en sitio.
        updateUrl(wasOpen || options.historyMode === 'none' ? 'replace' : 'push');
        root.dispatchEvent(new CustomEvent('genyoga:calendar:open', { detail: { week: state.weekStart, mode: state.mode } }));
        await loadWeek();
        if (!state.classId) {
            el.panel.scrollTo({ top: 0, behavior: 'auto' });
        }
        el.close.focus({ preventScroll: true });
    }

    function hidePanel() {
        el.panel.hidden = true;
        el.panel.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('gy-calendar-open');
        setBackgroundInert(false);
        stopPolling();
        state.open = false;
        root.dispatchEvent(new CustomEvent('genyoga:calendar:close'));
        if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
            state.lastFocus.focus();
        }
    }

    function close() {
        if (!state.open) return;
        if (state.historyPushed && isCalendarHash(root.location.hash)) {
            state.historyPushed = false;
            root.history.back();
            return;
        }
        hidePanel();
        clearCalendarUrl();
        // Cada apertura parte de estado limpio: la URL ya quedó limpia.
        state.mode = 'clases';
        state.teacher = '';
        state.style = '';
        state.classId = null;
        state.oferta = '';
        state.explicitWeek = false;
        state.targetResolved = false;
        parseUrlState();
    }

    function navigateWeek(dayDelta) {
        const nextWeek = addDays(state.weekStart, dayDelta);
        if (dayDelta < 0 && nextWeek < SEASON_START_WEEK) return;
        state.weekStart = nextWeek;
        state.classId = null;
        state.selectedDay = '';
        state.explicitWeek = state.weekStart !== defaultWeekStart();
        state.targetResolved = true;
        updateUrl('replace');
        loadWeek();
        el.panel.scrollTo({ top: 0, behavior: 'smooth' });
    }

    async function goToClass(classId) {
        const item = state.classes.find(entry => entry.id === safePositiveInteger(classId));
        if (!item || getEventState(item).disabled) return;

        let hasSession = false;
        if (state.client?.auth?.getSession) {
            try {
                const { data } = await state.client.auth.getSession();
                hasSession = Boolean(data?.session?.user);
            } catch (_) {
                hasSession = false;
            }
        }

        if (item.classType === 'psicologia' || item.classType === 'nutricion' || item.classType === 'consulta' || item.classType === 'consulta_grupal') {
            if (item.isVirtual) {
                const params = new URLSearchParams({
                    view: item.classType === 'psicologia' ? 'psicologia' : (item.classType === 'nutricion' ? 'nutricion' : 'consultas'),
                    clase: String(item.id),
                    from: 'calendario',
                    virtual: 'true',
                    fecha: item.dateKey,
                    hora: formatTime(item.start),
                    profesor_id: String(item.professor.id)
                });
                if (!hasSession) params.set('prompt', 'register');
                root.location.href = `profile.html?${params.toString()}`;
                return;
            }

            // Clases o sesiones introductorias presenciales en el estudio (ej. PNI con Isabel)
            const params = new URLSearchParams({
                view: 'horarios',
                clase: String(item.id),
                fecha: item.dateKey,
                from: 'calendario'
            });
            if (item.isFree) params.set('intro', 'true');
            if (item.professor?.slug) params.set('teacher', item.professor.slug);
            if (!hasSession) params.set('prompt', 'register');
            root.location.href = `profile.html?${params.toString()}`;
            return;
        }

        if (item.classType === 'taller' || item.classType === 'especial' || item.classType === 'clase_especial') {
            try { localStorage.setItem('pending_booking_clase_id', String(item.id)); } catch (_) {}
            const params = new URLSearchParams({
                view: 'especiales',
                clase: String(item.id),
                auto_book: 'true',
                from: 'calendario'
            });
            if (!hasSession) params.set('prompt', 'register');
            root.location.href = `profile.html?${params.toString()}`;
            return;
        }

        const params = new URLSearchParams({
            view: 'horarios',
            clase: String(item.id),
            from: 'calendario'
        });
        if (item.companionModality) {
            params.set('oferta', item.companionModality);
            params.set('companion_modality', item.companionModality);
        } else if (item.isFree || state.oferta) {
            params.set('oferta', state.oferta || 'yoga');
        }
        if (!hasSession) {
            params.set('prompt', 'register');
        }
        root.location.href = `profile.html?${params.toString()}`;
    }

    function bindEvents() {
        // Reorden de navegación: el botón de atrás del calendario lleva a la
        // landing page (index.html); el acceso a la vista clásica de clases
        // queda en la pestaña «Ver sesiones» del propio topbar del calendario.
        el.close.addEventListener('click', () => { root.location.href = 'index.html'; });
        el.prevWeek.addEventListener('click', () => {
            if (state.weekStart <= SEASON_START_WEEK) return;
            navigateWeek(-7);
        });
        el.nextWeek.addEventListener('click', () => navigateWeek(7));
        el.today.addEventListener('click', () => {
            state.weekStart = defaultWeekStart();
            state.classId = null;
            state.selectedDay = todayKeyMadrid() < SEASON_START_DATE ? SEASON_START_DATE : todayKeyMadrid();
            state.explicitWeek = false;
            state.targetResolved = true;
            updateUrl('replace');
            loadWeek();
        });
        el.retry.addEventListener('click', () => loadWeek());
        el.emptyNext.addEventListener('click', () => navigateWeek(7));
        el.clearFilters.addEventListener('click', () => {
            state.style = '';
            state.teacher = '';
            state.oferta = '';
            state.classId = null;
            state.targetResolved = true;
            updateUrl('replace');
            render();
        });
        const modeToggle = document.getElementById('calendar-mode-toggle');
        if (modeToggle) {
            modeToggle.addEventListener('click', event => {
                const btn = event.target.closest('[data-calendar-mode]');
                if (!btn) return;
                const newMode = btn.dataset.calendarMode;
                if ((newMode === 'todo' || newMode === 'global' || newMode === 'clases' || newMode === 'consultas' || newMode === 'talleres') && state.mode !== newMode) {
                    state.mode = newMode === 'global' ? 'todo' : newMode;
                    state.style = '';
                    state.teacher = '';
                    state.classId = null;
                    syncModeTabState();
                    loadWeek();
                }
            });
            modeToggle.addEventListener('keydown', event => {
                const tabs = [...modeToggle.querySelectorAll('[role="tab"]')];
                const currentIndex = tabs.indexOf(document.activeElement);
                if (currentIndex < 0) return;
                let nextIndex = -1;
                if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
                else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
                else if (event.key === 'Home') nextIndex = 0;
                else if (event.key === 'End') nextIndex = tabs.length - 1;
                if (nextIndex < 0) return;
                event.preventDefault();
                tabs[nextIndex].focus();
                tabs[nextIndex].click();
            });
        }

        el.styleFilters.addEventListener('click', event => {
            const button = event.target.closest('[data-calendar-style], [data-calendar-teacher]');
            if (!button) return;
            if (button.dataset.calendarTeacher !== undefined) {
                const targetTeacher = normalizeTeacherParam(button.dataset.calendarTeacher);
                state.teacher = state.teacher === targetTeacher ? '' : targetTeacher;
                state.style = '';
            } else if (button.dataset.calendarStyle !== undefined) {
                const targetStyle = button.dataset.calendarStyle;
                if (!targetStyle) {
                    state.style = '';
                } else {
                    const normTarget = canonicalStyle(targetStyle);
                    const isAlreadyActive = state.style === normTarget
                        || (normTarget === 'power-vinyasa' && state.style === 'vinyasa')
                        || (normTarget === 'yoga-alineacion' && state.style === 'yoga-para-hombres');
                    state.style = isAlreadyActive ? '' : normTarget;
                }
            }
            state.classId = null;
            state.targetResolved = true;
            updateUrl('replace');
            render();
        });
        el.panel.addEventListener('click', event => {
            const classButton = event.target.closest('[data-calendar-class]');
            if (classButton) goToClass(classButton.dataset.calendarClass);

            const dayButton = event.target.closest('[data-calendar-day]');
            if (dayButton) {
                state.selectedDay = validDateKey(dayButton.dataset.calendarDay) || state.selectedDay;
                renderMobile(filteredClasses());
            }
        });
        document.addEventListener('keydown', event => {
            if (!state.open) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = [...el.panel.querySelectorAll(
                'button:not([disabled]), a[href], select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )].filter(node => !node.hidden && node.offsetParent !== null);
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });
        root.addEventListener('languageChanged', () => render());
        const handleLocationChange = () => {
            if (isCalendarHash(root.location.hash)) {
                parseUrlState();
                if (!state.open) open({ historyMode: 'none' });
                else {
                    resolveTargetIfNeeded().then(() => loadWeek());
                }
            } else {
                hidePanel();
                parseUrlState();
            }
        };
        root.addEventListener('popstate', handleLocationChange);
        root.addEventListener('hashchange', handleLocationChange);
        root.addEventListener('focus', () => {
            if (state.open) loadWeek({ silent: true });
        });
        root.addEventListener('online', () => {
            if (state.open) loadWeek({ silent: true });
        });
        root.addEventListener('genyoga:network-restored', () => {
            if (!state.open) return;
            state.error = null;
            loadWeek({ silent: true });
        });
        root.addEventListener('genyoga:app-active', () => {
            if (!state.open) return;
            const now = Date.now();
            if (now - state.lastBackgroundRefreshAt >= REFRESH_INTERVAL_MS) {
                state.lastBackgroundRefreshAt = now;
                loadWeek({ silent: true });
            }
        });
        document.addEventListener('visibilitychange', () => {
            if (state.open && document.visibilityState === 'visible') {
                const now = Date.now();
                if (now - state.lastBackgroundRefreshAt >= REFRESH_INTERVAL_MS) {
                    state.lastBackgroundRefreshAt = now;
                    loadWeek({ silent: true });
                }
            }
        });
        root.addEventListener('genyoga:network-error', () => {
            if (!state.open) return;
            clearTimeout(state.networkTimer);
            state.networkTimer = setTimeout(() => {
                state.networkTimer = null;
                loadWeek({ silent: true });
            }, OFFLINE_REFRESH_DEBOUNCE_MS);
        });
    }

    function scheduleRealtimeReload(typeColorsChanged) {
        if (typeColorsChanged) state.typeColorsLoaded = false;
        if (!state.open) {
            state.dirty = true;
            return;
        }
        clearTimeout(state.reloadTimer);
        state.reloadTimer = setTimeout(() => loadWeek({ silent: true }), 350);
    }

    function subscribeRealtime() {
        if (!state.client?.channel) return;
        state.realtimeChannel = state.client
            .channel('public:weekly-schedule')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'clases' }, () => {
                scheduleRealtimeReload(false);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'profesionales' }, () => {
                scheduleRealtimeReload(false);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'tipos_clases' }, () => {
                scheduleRealtimeReload(true);
            })
            .subscribe();

        root.addEventListener('beforeunload', () => {
            clearTimeout(state.reloadTimer);
            stopPolling();
            if (state.realtimeChannel) state.client.removeChannel(state.realtimeChannel);
        }, { once: true });
    }

    function collectElements() {
        Object.assign(el, {
            panel: document.getElementById('public-calendar-panel'),
            close: document.getElementById('public-calendar-close'),
            prevWeek: document.getElementById('calendar-prev-week'),
            nextWeek: document.getElementById('calendar-next-week'),
            today: document.getElementById('calendar-today'),
            weekRange: document.getElementById('calendar-week-range'),
            styleFilters: document.getElementById('calendar-style-filters'),
            clearFilters: document.getElementById('calendar-clear-filters'),
            selection: document.getElementById('calendar-selection-note'),
            status: document.getElementById('calendar-status'),
            skeleton: document.getElementById('calendar-skeleton'),
            error: document.getElementById('calendar-error'),
            retry: document.getElementById('calendar-retry'),
            empty: document.getElementById('calendar-empty'),
            emptyCopy: document.getElementById('calendar-empty-copy'),
            emptyNext: document.getElementById('calendar-empty-next'),
            desktop: document.getElementById('calendar-desktop'),
            tableHead: document.getElementById('calendar-table-head'),
            tableBody: document.getElementById('calendar-table-body'),
            mobile: document.getElementById('calendar-mobile'),
            dayTabs: document.getElementById('calendar-day-tabs'),
            dayAgenda: document.getElementById('calendar-day-agenda')
        });
        return Object.values(el).every(Boolean);
    }

    function init(options = {}) {
        if (state.initialized) return;
        if (!collectElements()) {
            console.error('El calendario público no pudo inicializarse porque falta parte de su interfaz.');
            return;
        }
        state.client = options.client || null;
        state.initialized = true;
        parseUrlState();
        bindEvents();
        subscribeRealtime();
        syncStaticCopy();
        document.addEventListener('DOMContentLoaded', () => {
            if (state.open) setBackgroundInert(true);
        }, { once: true });

        if (shouldAutoOpenFromUrl()) {
            open({ historyMode: 'none' });
        } else if (state.pendingOpenOptions) {
            const pending = state.pendingOpenOptions;
            state.pendingOpenOptions = null;
            open(pending);
        }
    }

    root.GENPublicCalendar = Object.freeze({
        init,
        open,
        close,
        refresh: () => loadWeek({ silent: true }),
        canonicalStyle,
        isPublicScheduleSlot,
        consultationStartMinutesFor,
        consultationDurationMinutesFor,
        getEventState,
        resolveWorkshopPriceHint
    });
})(typeof window !== 'undefined' ? window : globalThis);
