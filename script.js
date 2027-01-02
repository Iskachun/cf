const API_BASE = "https://codeforces.com/api";
const form = document.querySelector("#search-form");
const input = document.querySelector("#handle-input");
const searchButton = document.querySelector("#search-button");
const message = document.querySelector("#search-message");
const welcomePanel = document.querySelector("#welcome-panel");
const profilePanel = document.querySelector("#profile-panel");
const virtualChartCanvas = document.querySelector("#virtual-rating-chart");
const virtualChartWrap = document.querySelector("#virtual-chart-wrap");
const virtualChartTooltip = document.querySelector("#virtual-chart-tooltip");
const profileView = document.querySelector("#profile-view");
const archiveView = document.querySelector("#archive-view");
const archiveRows = document.querySelector("#archive-rows");
const archiveCount = document.querySelector("#archive-count");
const archiveState = document.querySelector("#archive-state");
const archiveSearch = document.querySelector("#archive-search");
const archiveYear = document.querySelector("#archive-year");
const archiveCompletionFilter = document.querySelector("#archive-completion-filter");
const archiveHandleForm = document.querySelector("#archive-handle-form");
const archiveHandleInput = document.querySelector("#archive-handle");
const archiveHandleButton = document.querySelector("#archive-handle-button");
const archiveHandleStatus = document.querySelector("#archive-handle-status");
const recentHandlesList = document.querySelector("#recent-handles");
let activeVirtualRecords = [];
let divisionOneContests = null;
let archiveDoneContestIds = null;
let archiveDoneHandle = null;
let archiveScannedSubmissionCount = 0;

const archiveEnd = Date.UTC(2024, 0, 1) / 1000;
const virtualRatingStart = 1500;
const virtualSubmissionPageSize = 10000;
const apiRequestIntervalMs = 2100;
let apiRequestQueue = Promise.resolve();
let lastApiRequestStarted = 0;

function colorForRating(rating) {
	if (rating >= 2400) return "#ff0000";
	if (rating >= 2100) return "#ff8c00";
	if (rating >= 1900) return "#aa00aa";
	if (rating >= 1600) return "#0000ff";
	if (rating >= 1400) return "#03a89e";
	if (rating >= 1200) return "#008000";
	return "#808080";
}

function rankForRating(rating) {
	if (rating >= 3000) return "Legendary Grandmaster";
	if (rating >= 2600) return "International Grandmaster";
	if (rating >= 2400) return "Grandmaster";
	if (rating >= 2300) return "International Master";
	if (rating >= 2100) return "Master";
	if (rating >= 1900) return "Candidate Master";
	if (rating >= 1600) return "Expert";
	if (rating >= 1400) return "Specialist";
	if (rating >= 1200) return "Pupil";
	return "Newbie";
}

function escapeHtml(value) {
	return String(value ?? "").replace(/[&<>"']/g, (character) => ({
		"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
	})[character]);
}

function formatDate(timestamp, options = { year: "numeric", month: "short", day: "numeric" }) {
	if (!timestamp) return "-";
	return new Intl.DateTimeFormat(undefined, options).format(new Date(timestamp * 1000));
}

function loadRecentHandles() {
	try {
		const handles = JSON.parse(localStorage.getItem("cf-scope-recent-handles") || "[]");
		return Array.isArray(handles) ? handles.filter((handle) => typeof handle === "string") : [];
	} catch {
		return [];
	}
}

function rememberHandle(handle) {
	const normalized = handle.trim();
	if (!normalized) return;
	const handles = [normalized, ...loadRecentHandles().filter((item) => item.toLocaleLowerCase() !== normalized.toLocaleLowerCase())].slice(0, 10);
	try {
		localStorage.setItem("cf-scope-recent-handles", JSON.stringify(handles));
	} catch {
		return;
	}
	recentHandlesList.replaceChildren(...handles.map((item) => {
		const option = document.createElement("option");
		option.value = item;
		return option;
	}));
}

function syncHandleInputs(source, value) {
	const target = source === input ? archiveHandleInput : input;
	source.value = value;
	target.value = value;
	if (archiveDoneHandle?.toLocaleLowerCase() !== value.trim().toLocaleLowerCase()) {
		archiveDoneHandle = null;
		archiveDoneContestIds = null;
		archiveCompletionFilter.value = "all";
		archiveHandleStatus.textContent = "Submit a handle to mark its virtual contests.";
		renderDivisionOneContests();
	}
}

async function getApiResult(method, parameters) {
	const query = new URLSearchParams(parameters);
	const url = `${API_BASE}/${method}?${query}`;
	for (let attempt = 0; attempt < 3; attempt++) {
		const slot = apiRequestQueue.then(async () => {
			const wait = Math.max(0, apiRequestIntervalMs - (Date.now() - lastApiRequestStarted));
			if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
			lastApiRequestStarted = Date.now();
		});
		apiRequestQueue = slot.catch(() => {});
		await slot;

		const response = await fetch(url);
		const result = await response.json().catch(() => null);
		if ((response.status === 429 || response.status === 503) && attempt < 2) {
			const retryAfter = Number(response.headers.get("Retry-After"));
			const delay = Number.isFinite(retryAfter) && retryAfter > 0
				? retryAfter * 1000
				: apiRequestIntervalMs * (attempt + 1);
			await new Promise((resolve) => setTimeout(resolve, delay));
			continue;
		}
		if (!response.ok) throw new Error(result?.comment || `Codeforces returned HTTP ${response.status}.`);
		if (result.status !== "OK") throw new Error(result.comment || "Codeforces could not complete this request.");
		return result.result;
	}
	throw new Error("Codeforces is temporarily rate-limiting requests. Please try again shortly.");
}

function isDivisionOneContest(contest) {
	return /\bdiv(?:ision)?\.?\s*1\b/i.test(contest.name);
}

function showView(view) {
	const showArchive = view === "archive";
	profileView.hidden = showArchive;
	archiveView.hidden = !showArchive;
	document.querySelectorAll(".nav-tab").forEach((tab) => {
		const active = tab.dataset.view === view;
		tab.classList.toggle("is-active", active);
		tab.setAttribute("aria-pressed", String(active));
	});
	if (showArchive) loadDivisionOneContests();
	else if (!profilePanel.hidden && activeVirtualRecords.length) {
		requestAnimationFrame(() => drawVirtualRatingChart(activeVirtualRecords));
	}
}

function renderDivisionOneContests() {
	if (!divisionOneContests) return;
	const query = archiveSearch.value.trim().toLocaleLowerCase();
	const selectedYear = archiveYear.value;
	const hasCurrentHandle = archiveDoneContestIds !== null && archiveDoneHandle?.toLocaleLowerCase() === archiveHandleInput.value.trim().toLocaleLowerCase();
	archiveCompletionFilter.disabled = !hasCurrentHandle;
	if (!hasCurrentHandle) archiveCompletionFilter.value = "all";
	const selectedCompletion = hasCurrentHandle ? archiveCompletionFilter.value : "all";
	const filtered = divisionOneContests.filter((contest) => {
		const year = new Date(contest.startTimeSeconds * 1000).getUTCFullYear();
		const done = hasCurrentHandle && archiveDoneContestIds.has(contest.id);
		const completionMatches = selectedCompletion === "all" || (selectedCompletion === "done" ? done : !done);
		return (selectedYear === "all" || year === Number(selectedYear)) && contest.name.toLocaleLowerCase().includes(query) && completionMatches;
	});
	archiveCount.textContent = `${filtered.length.toLocaleString()} of ${divisionOneContests.length.toLocaleString()} contests`;
	archiveState.hidden = filtered.length > 0;
	archiveRows.innerHTML = "";
	if (archiveDoneHandle && archiveDoneContestIds) {
		const doneCount = divisionOneContests.filter((contest) => archiveDoneContestIds.has(contest.id)).length;
		archiveHandleStatus.textContent = `${archiveDoneHandle}: checked ${archiveScannedSubmissionCount.toLocaleString()} submissions; ${doneCount} virtual contests are in this archive.`;
	}
	if (!filtered.length) {
		archiveState.textContent = "No Division 1 contests match these filters.";
		return;
	}
	archiveRows.innerHTML = filtered.map((contest) => {
		const date = new Date(contest.startTimeSeconds * 1000);
		const dateText = date.toISOString().slice(0, 10);
		const year = date.getUTCFullYear();
		const unrated = /\bunrated\b/i.test(contest.name);
		const hasCurrentHandle = archiveDoneContestIds !== null && archiveDoneHandle?.toLocaleLowerCase() === archiveHandleInput.value.trim().toLocaleLowerCase();
		const handleDone = hasCurrentHandle && archiveDoneContestIds.has(contest.id);
		const ratingStatus = unrated ? "Unrated" : "Rated";
		const handleStatus = !hasCurrentHandle ? "Add handle" : handleDone ? "Done" : "Not done";
		return `<tr class="${handleDone ? "archive-row-done" : ""}">
			<td class="archive-number">${divisionOneContests.indexOf(contest) + 1}</td>
			<td><a href="https://codeforces.com/contest/${encodeURIComponent(contest.id)}" target="_blank" rel="noreferrer">${escapeHtml(contest.name)}</a></td>
			<td>${dateText}</td>
			<td><span class="contest-type">${escapeHtml(contest.type || "CF")}</span><span class="contest-year">${year}</span></td>
			<td><span class="archive-badge ${unrated ? "unrated" : "rated"}" title="${unrated ? "Contest title marks it as unrated" : "Contest is not marked unrated"}">${ratingStatus}</span></td>
			<td><span class="archive-badge ${archiveDoneContestIds === null ? "pending" : handleDone ? "done" : "not-done"}">${handleStatus}</span></td>
		</tr>`;
	}).join("");
}

function archiveVirtualContestKey(handle) {
	return `cf-scope-archive-virtual-contests:${handle.toLocaleLowerCase()}`;
}

function loadArchiveVirtualContestIds(handle) {
	try {
		const saved = JSON.parse(localStorage.getItem(archiveVirtualContestKey(handle)) || "null");
		return Array.isArray(saved) ? new Set(saved) : null;
	} catch {
		return null;
	}
}

function saveArchiveVirtualContestIds(handle, contestIds) {
	try {
		localStorage.setItem(archiveVirtualContestKey(handle), JSON.stringify([...contestIds]));
		return true;
	} catch {
		return false;
	}
}

function updateArchiveParticipation(handle, contestIds, scannedCount) {
	archiveDoneHandle = handle;
	archiveDoneContestIds = contestIds;
	archiveScannedSubmissionCount = scannedCount;
	const archiveDoneCount = divisionOneContests?.filter((contest) => contestIds.has(contest.id)).length ?? 0;
	const saved = saveArchiveVirtualContestIds(handle, contestIds);
	archiveHandleStatus.textContent = `${handle}: checked ${scannedCount.toLocaleString()} submissions; ${archiveDoneCount} virtual contests are in this archive.${saved ? "" : " Could not save this result in the browser."}`;
	renderDivisionOneContests();
}

async function loadDivisionOneContests() {
	if (divisionOneContests) {
		renderDivisionOneContests();
		return;
	}
	archiveCount.textContent = "Loading contests...";
	archiveState.hidden = true;
	try {
		const contests = await getApiResult("contest.list", { gym: "false" });
		divisionOneContests = contests
			.filter((contest) => contest.startTimeSeconds < archiveEnd && isDivisionOneContest(contest))
			.sort((first, second) => second.startTimeSeconds - first.startTimeSeconds);
		const years = [...new Set(divisionOneContests.map((contest) => new Date(contest.startTimeSeconds * 1000).getUTCFullYear()))]
			.sort((first, second) => second - first);
		for (const year of years) {
			const option = document.createElement("option");
			option.value = String(year);
			option.textContent = String(year);
			archiveYear.append(option);
		}
		renderDivisionOneContests();
	} catch (error) {
		archiveCount.textContent = "Contest archive unavailable";
		archiveState.textContent = error instanceof TypeError
			? "Could not reach the Codeforces API. Check your connection and try again."
			: error.message;
		archiveState.hidden = false;
	}
}

function setLoading(loading) {
	searchButton.disabled = loading;
	searchButton.querySelector("span:first-child").textContent = loading ? "Loading profile" : "Explore profile";
	searchButton.querySelector(".button-arrow").textContent = loading ? "..." : "↗";
	input.disabled = loading;
	archiveHandleInput.disabled = loading;
	archiveHandleButton.disabled = loading;
	archiveHandleButton.textContent = loading ? "Looking up..." : "Look up both";
}

function setMessage(text, kind = "error") {
	message.textContent = text;
	message.dataset.kind = kind;
}

function renderProfile(handle) {
	document.querySelector("#profile-handle").textContent = handle;
	document.querySelector("#profile-handle-link").href = `https://codeforces.com/profile/${encodeURIComponent(handle)}`;
	welcomePanel.hidden = true;
	profilePanel.hidden = false;
	renderVirtualRating(handle, loadVirtualRecords(handle), "Scanning full submission history...");
	syncVirtualRating(handle);
	setMessage("");
}

function virtualStorageKey(handle) {
	return `cf-scope-virtual-rating:${handle.toLocaleLowerCase()}`;
}

function loadVirtualRecords(handle) {
	try {
		const saved = JSON.parse(localStorage.getItem(virtualStorageKey(handle)) || "[]");
		return Array.isArray(saved) ? saved : [];
	} catch {
		return [];
	}
}

function saveVirtualRecords(handle, records) {
	try {
		localStorage.setItem(virtualStorageKey(handle), JSON.stringify(records));
		return true;
	} catch {
		return false;
	}
}

function virtualCheckpointKey(handle) {
	return `cf-scope-virtual-checkpoint:v2:${handle.toLocaleLowerCase()}`;
}

function loadVirtualCheckpoint(handle) {
	try {
		const value = Number(localStorage.getItem(virtualCheckpointKey(handle)));
		return Number.isFinite(value) && value > 0 ? value : null;
	} catch {
		return null;
	}
}

function saveVirtualCheckpoint(handle, timestamp) {
	try {
		localStorage.setItem(virtualCheckpointKey(handle), String(timestamp));
		return true;
	} catch {
		return false;
	}
}

async function scanVirtualSubmissions(handle, onProgress, forceFullHistory = false) {
	const checkpoint = forceFullHistory ? null : loadVirtualCheckpoint(handle);
	const virtualSubmissions = [];
	let from = 1;
	let scannedCount = 0;
	let newestScanned = null;
	let reachedCheckpoint = false;

	while (true) {
		const page = await getApiResult("user.status", {
			handle,
			from: String(from),
			count: String(virtualSubmissionPageSize),
		});
		if (!page.length) break;

		scannedCount += page.length;
		if (newestScanned === null) newestScanned = page[0].creationTimeSeconds;
		virtualSubmissions.push(...page.filter((submission) => submission.author?.participantType === "VIRTUAL"));
		onProgress(scannedCount);

		if (checkpoint !== null && page.some((submission) => submission.creationTimeSeconds <= checkpoint)) {
			reachedCheckpoint = true;
			break;
		}
		if (page.length < virtualSubmissionPageSize) break;
		from += page.length;
	}

	if (!reachedCheckpoint && newestScanned !== null) saveVirtualCheckpoint(handle, newestScanned);
	return { submissions: virtualSubmissions, scannedCount };
}

function recalculateVirtualRatings(records) {
	let currentRating = virtualRatingStart;
	return [...records]
		.sort((first, second) => first.startedAt - second.startedAt || first.id.localeCompare(second.id))
		.map((record) => {
			if (!Number.isFinite(record.performance)) {
				return { ...record, ratingBefore: currentRating, change: 0, ratingAfter: currentRating };
			}
			const change = Math.round((record.performance - currentRating) / 4);
			currentRating += change;
			return { ...record, ratingBefore: currentRating - change, change, ratingAfter: currentRating };
		});
}

function renderVirtualRating(handle, records, statusText) {
	const summary = document.querySelector("#virtual-rating-summary");
	const status = document.querySelector("#virtual-sync-status");
	const empty = document.querySelector("#virtual-chart-empty");
	const tbody = document.querySelector("#virtual-result-rows");
	const tableEmpty = document.querySelector("#virtual-result-empty");
	const currentRatingElement = document.querySelector("#virtual-current-rating");
	const rankNameElement = document.querySelector("#virtual-rank-name");
	const ordered = recalculateVirtualRatings([...records].sort((first, second) => first.startedAt - second.startedAt || first.id.localeCompare(second.id)));
	activeVirtualRecords = ordered;
	const currentRating = ordered.length ? ordered[ordered.length - 1].ratingAfter : virtualRatingStart;
	const currentRank = rankForRating(currentRating);
	status.textContent = statusText;
	summary.textContent = `${ordered.length} ${ordered.length === 1 ? "run" : "runs"} · starts at 1500`;
	currentRatingElement.textContent = currentRating.toLocaleString();
	currentRatingElement.style.color = colorForRating(currentRating);
	rankNameElement.textContent = currentRank;
	rankNameElement.style.color = colorForRating(currentRating);
	virtualChartCanvas.hidden = ordered.length === 0;
	empty.hidden = ordered.length > 0;
	virtualChartWrap.hidden = ordered.length === 0;
	virtualChartCanvas.setAttribute("aria-label", "Estimated virtual rating history chart");
	if (ordered.length) drawVirtualRatingChart(ordered);
	tbody.innerHTML = ordered.slice().reverse().map((record) => {
		const contestUrl = `https://codeforces.com/contest/${encodeURIComponent(record.contestId)}`;
		const changeClass = record.change > 0 ? "positive" : record.change < 0 ? "negative" : "";
		const rankColor = colorForRating(record.ratingAfter);
		const performanceCell = Number.isFinite(record.performance)
			? `<span class="cf-rating-value" style="color:${colorForRating(record.performance)}">${record.performance.toLocaleString()} · ${rankForRating(record.performance)}</span>`
			: escapeHtml(record.unavailableReason || "Unavailable");
		return `<tr>
			<td><a href="${contestUrl}" target="_blank" rel="noreferrer">${escapeHtml(record.contestName)}</a></td>
			<td>${escapeHtml(record.contestDate || "-")}</td>
			<td>${new Date(record.startedAt * 1000).toISOString().slice(0, 10)}</td>
			<td>${record.solved} / ${record.problemCount ?? "-"}</td>
			<td>${record.estimatedRank?.toLocaleString() ?? "-"}</td>
			<td>${performanceCell}</td>
			<td class="${changeClass}">${Number.isFinite(record.performance) ? `${record.change > 0 ? "+" : ""}${record.change}` : "-"}</td>
			<td><span class="cf-rating-value" style="color:${rankColor}">${record.ratingAfter.toLocaleString()} · ${rankForRating(record.ratingAfter)}</span></td>
		</tr>`;
	}).join("");
	tableEmpty.hidden = ordered.length > 0;
}

function estimateVirtualPerformance(estimatedRank, ratingChanges) {
	const ratings = ratingChanges.map((change) => change.oldRating).filter(Number.isFinite);
	if (!ratings.length) return null;
	const ratedRank = Math.max(1, Math.min(ratings.length, 1 + ratingChanges.filter((change) => change.rank < estimatedRank).length));
	let low = 0;
	let high = 5000;
	for (let iteration = 0; iteration < 48; iteration++) {
		const performance = (low + high) / 2;
		const expectedRank = 1 + ratings.reduce((sum, rating) => sum + 1 / (1 + 10 ** ((performance - rating) / 400)), 0);
		if (expectedRank > ratedRank) low = performance;
		else high = performance;
	}
	return Math.round((low + high) / 2);
}

function summarizeVirtualRun(submissions) {
	const byProblem = new Map();
	for (const submission of submissions) {
		const key = submission.problem.index;
		if (!byProblem.has(key)) byProblem.set(key, []);
		byProblem.get(key).push(submission);
	}
	let solved = 0;
	let penalty = 0;
	for (const attempts of byProblem.values()) {
		attempts.sort((first, second) => first.relativeTimeSeconds - second.relativeTimeSeconds);
		const acceptedIndex = attempts.findIndex((attempt) => attempt.verdict === "OK");
		if (acceptedIndex < 0) continue;
		solved++;
		const accepted = attempts[acceptedIndex];
		const wrongAttempts = attempts.slice(0, acceptedIndex).filter((attempt) => attempt.verdict !== "COMPILATION_ERROR").length;
		penalty += Math.floor(accepted.relativeTimeSeconds / 60) + wrongAttempts * 20;
	}
	return { solved, penalty };
}

function estimateVirtualRank(runSummary, standings) {
	const rankedRows = standings.rows.map((row) => ({
		rank: row.rank,
		solved: row.problemResults.filter((result) => result.points > 0).length,
		penalty: row.penalty,
	}));
	return 1 + rankedRows.filter((row) => row.solved > runSummary.solved || (row.solved === runSummary.solved && row.penalty <= runSummary.penalty)).length;
}

function getVirtualChartBounds(records) {
	const values = [virtualRatingStart, ...records.flatMap((record) => [record.performance, record.ratingAfter]).filter(Number.isFinite)];
	let minimum = Math.floor(Math.min(...values) / 200) * 200;
	let maximum = Math.ceil(Math.max(...values) / 200) * 200;
	if (maximum - minimum < 600) {
		const midpoint = (maximum + minimum) / 2;
		minimum = Math.max(0, Math.floor((midpoint - 300) / 200) * 200);
		maximum = minimum + 600;
	}
	return { minimum, maximum };
}

function drawVirtualRatingChart(records) {
	const bounds = virtualChartWrap.getBoundingClientRect();
	if (!bounds.width || !records.length) return;
	const ratio = window.devicePixelRatio || 1;
	virtualChartCanvas.width = Math.round(bounds.width * ratio);
	virtualChartCanvas.height = Math.round(bounds.height * ratio);
	const context = virtualChartCanvas.getContext("2d");
	context.setTransform(ratio, 0, 0, ratio, 0, 0);
	const width = bounds.width;
	const height = bounds.height;
	const padding = { top: 14, right: 12, bottom: 29, left: 45 };
	const plotWidth = width - padding.left - padding.right;
	const plotHeight = height - padding.top - padding.bottom;
	const { minimum, maximum } = getVirtualChartBounds(records);
	const valuesWithStart = [virtualRatingStart, ...records.map((record) => record.ratingAfter)];
	const pointX = (index) => padding.left + (index / (valuesWithStart.length - 1)) * plotWidth;
	const pointY = (rating) => padding.top + ((maximum - rating) / (maximum - minimum)) * plotHeight;
	context.clearRect(0, 0, width, height);
	context.font = "10px Consolas, monospace";
	context.textBaseline = "middle";
	context.textAlign = "right";
	const rankBands = [
		{ min: 0, max: 1200, fill: "rgba(128,128,128,.1)", edge: "rgba(128,128,128,.34)" },
		{ min: 1200, max: 1400, fill: "rgba(0,128,0,.11)", edge: "rgba(0,128,0,.36)" },
		{ min: 1400, max: 1600, fill: "rgba(3,168,158,.12)", edge: "rgba(3,168,158,.38)" },
		{ min: 1600, max: 1900, fill: "rgba(0,0,255,.09)", edge: "rgba(0,0,255,.32)" },
		{ min: 1900, max: 2100, fill: "rgba(170,0,170,.1)", edge: "rgba(170,0,170,.35)" },
		{ min: 2100, max: 2300, fill: "rgba(255,140,0,.12)", edge: "rgba(255,140,0,.38)" },
		{ min: 2300, max: 2400, fill: "rgba(255,140,0,.14)", edge: "rgba(255,140,0,.42)" },
		{ min: 2400, max: 2600, fill: "rgba(255,0,0,.09)", edge: "rgba(255,0,0,.32)" },
		{ min: 2600, max: 3000, fill: "rgba(255,0,0,.12)", edge: "rgba(255,0,0,.38)" },
		{ min: 3000, max: Infinity, fill: "rgba(255,0,0,.14)", edge: "rgba(255,0,0,.42)" },
	];
	for (const band of rankBands) {
		const lower = Math.max(minimum, band.min);
		const upper = Math.min(maximum, band.max);
		if (upper <= lower) continue;
		const top = pointY(upper);
		const bottom = pointY(lower);
		context.fillStyle = band.fill;
		context.fillRect(padding.left, top, plotWidth, bottom - top);
		if (band.max > minimum && band.max < maximum) {
			context.beginPath();
			context.strokeStyle = band.edge;
			context.lineWidth = 1;
			context.moveTo(padding.left, pointY(band.max));
			context.lineTo(width - padding.right, pointY(band.max));
			context.stroke();
		}
	}
	const labelStep = Math.max(400, Math.ceil((maximum - minimum) / 1200) * 200);
	const firstGridTick = Math.ceil(minimum / 200) * 200;
	for (let tick = firstGridTick; tick <= maximum; tick += 200) {
		const y = pointY(tick);
		const showLabel = tick % labelStep === 0;
		context.beginPath();
		context.strokeStyle = showLabel ? "#d8dee5" : "#edf0f3";
		context.lineWidth = showLabel ? 1 : 0.75;
		context.moveTo(padding.left, y);
		context.lineTo(width - padding.right, y);
		context.stroke();
		if (showLabel) {
			context.fillStyle = "#66717b";
			context.fillText(String(tick), padding.left - 9, y);
		}
	}
	context.lineWidth = 2;
	context.lineCap = "round";
	valuesWithStart.slice(1).forEach((rating, index) => {
		context.beginPath();
		context.moveTo(pointX(index), pointY(valuesWithStart[index]));
		context.lineTo(pointX(index + 1), pointY(rating));
		context.strokeStyle = colorForRating(rating);
		context.stroke();
	});
	valuesWithStart.forEach((rating, index) => {
		context.beginPath();
		context.arc(pointX(index) + (index ? 4 : 0), pointY(rating), index === 0 ? 3 : 4, 0, Math.PI * 2);
		context.fillStyle = colorForRating(rating);
		context.fill();
		if (index) {
			context.strokeStyle = "#fff";
			context.lineWidth = 2;
			context.stroke();
		}
	});
	records.forEach((record, index) => {
		if (!Number.isFinite(record.performance)) return;
		context.beginPath();
		context.arc(pointX(index + 1) - 4, pointY(record.performance), 4, 0, Math.PI * 2);
		context.fillStyle = "#dc8733";
		context.fill();
		context.strokeStyle = "#fff";
		context.lineWidth = 2;
		context.stroke();
	});
	const lastDate = records[records.length - 1].startedAt * 1000;
	context.fillStyle = "#777";
	context.textAlign = "left";
	context.fillText("START · 1500", padding.left, height - 10);
	if (records.length > 1) {
		const middleRecord = records[Math.floor((records.length - 1) / 2)];
		context.textAlign = "center";
		context.fillText(new Date(middleRecord.startedAt * 1000).toISOString().slice(0, 10), pointX(Math.floor((records.length - 1) / 2) + 1), height - 10);
	}
	context.textAlign = "right";
	context.fillText(new Date(lastDate).toISOString().slice(0, 10), width - padding.right, height - 10);
}

function showVirtualChartTooltip(event) {
	if (!activeVirtualRecords.length) return;
	const rect = virtualChartCanvas.getBoundingClientRect();
	const x = event.clientX - rect.left;
	const y = event.clientY - rect.top;
	const padding = { top: 14, right: 12, bottom: 29, left: 45 };
	const plotWidth = rect.width - padding.left - padding.right;
	const plotHeight = rect.height - padding.top - padding.bottom;
	const { minimum, maximum } = getVirtualChartBounds(activeVirtualRecords);
	const pointY = (rating) => padding.top + ((maximum - rating) / (maximum - minimum)) * plotHeight;
	let closest = null;
	for (let index = 0; index < activeVirtualRecords.length; index++) {
		const record = activeVirtualRecords[index];
		const centerX = padding.left + ((index + 1) / activeVirtualRecords.length) * plotWidth;
		const ratingDistance = Math.hypot(x - (centerX + 4), y - pointY(record.ratingAfter));
		const performanceDistance = Math.hypot(x - (centerX - 4), y - pointY(record.performance));
		const distance = Math.min(ratingDistance, performanceDistance);
		if (!closest || distance < closest.distance) closest = { record, distance };
	}
	if (!closest || closest.distance > 16) {
		virtualChartTooltip.hidden = true;
		return;
	}
	const { record } = closest;
	const virtualDate = new Date(record.startedAt * 1000).toISOString().slice(0, 10);
	const change = record.change > 0 ? `+${record.change}` : String(record.change);
	const performanceText = Number.isFinite(record.performance)
		? `Performance: ${record.performance}`
		: `Performance unavailable: ${record.unavailableReason || "unrated contest"}`;
	const ratingText = Number.isFinite(record.performance)
		? `Rating: ${record.ratingBefore} → ${record.ratingAfter} (${change})`
		: `Rating stays at ${record.ratingAfter}`;
	virtualChartTooltip.textContent = `${record.contestName}\nVirtual date: ${virtualDate}\n${performanceText}\n${ratingText}`;
	virtualChartTooltip.hidden = false;
	virtualChartTooltip.style.left = `${Math.max(4, Math.min(rect.width - virtualChartTooltip.offsetWidth - 4, x + 12))}px`;
	virtualChartTooltip.style.top = `${Math.max(4, Math.min(rect.height - virtualChartTooltip.offsetHeight - 4, y + 12))}px`;
}

async function syncVirtualRating(handle) {
	let records = loadVirtualRecords(handle);
	renderVirtualRating(handle, records, "Scanning full submission history...");
	try {
		const savedArchiveIds = loadArchiveVirtualContestIds(handle);
		const { submissions, scannedCount } = await scanVirtualSubmissions(handle, (count) => {
			renderVirtualRating(handle, records, `Scanning submissions · ${count.toLocaleString()} checked...`);
		}, savedArchiveIds === null);
		const archiveIds = savedArchiveIds || new Set();
		for (const submission of submissions) {
			if (submission.author?.participantType === "VIRTUAL" && submission.contestId) archiveIds.add(submission.contestId);
		}
		updateArchiveParticipation(handle, archiveIds, scannedCount);
		const runs = new Map();
		for (const submission of submissions) {
		const party = submission.author;
		if (party?.participantType !== "VIRTUAL" || !submission.contestId || !submission.problem?.index) continue;
		const runId = String(party.participantId || `${submission.contestId}:${party.startTimeSeconds}`);
		if (!runs.has(runId)) runs.set(runId, { id: runId, contestId: submission.contestId, startedAt: party.startTimeSeconds, submissions: [] });
		runs.get(runId).submissions.push(submission);
		}
		if (!runs.size) {
			renderVirtualRating(handle, records, `Scanned ${scannedCount.toLocaleString()} submissions; no virtual runs found.`);
			return;
		}

		renderVirtualRating(handle, records, "Found virtual submissions; checking contest results...");
		const contests = await getApiResult("contest.list", { gym: "false" });
		const eligibleContests = new Map(contests
			.filter((contest) => contest.phase === "FINISHED" && contest.startTimeSeconds < archiveEnd && isDivisionOneContest(contest))
			.map((contest) => [contest.id, contest]));
		const eligibleIds = new Set(eligibleContests.keys());
		const previousRecordCount = records.length;
		records = records.filter((record) => eligibleIds.has(Number(record.contestId)) && record.solved > 0);
		if (records.length !== previousRecordCount) {
			records = recalculateVirtualRatings(records);
			saveVirtualRecords(handle, records);
		}
		const matchingRuns = [...runs.values()]
			.filter((run) => eligibleContests.has(Number(run.contestId)))
			.map((run) => ({ ...run, summary: summarizeVirtualRun(run.submissions) }))
			.filter((run) => run.summary.solved > 0);
		const virtualSubmissionCount = matchingRuns.reduce((count, run) => count + run.submissions.length, 0);
		const previousEligibleRecords = records.length;
		records = records.filter((record) => record.solved > 0);
		if (records.length !== previousEligibleRecords) records = recalculateVirtualRatings(records);
		if (!matchingRuns.length) {
			renderVirtualRating(handle, records, `Scanned ${scannedCount.toLocaleString()} submissions; found no finished Div. 1 virtual runs before 2024.`);
			return;
		}
		let added = 0;
		let unavailable = 0;
		for (const [runIndex, run] of matchingRuns.entries()) {
			document.querySelector("#virtual-sync-status").textContent = `Estimating Div. 1 runs · ${runIndex + 1} of ${matchingRuns.length}...`;
			const contest = eligibleContests.get(Number(run.contestId));
			const contestDate = new Date(contest.startTimeSeconds * 1000).toISOString().slice(0, 10);
			const lastSubmission = Math.max(...run.submissions.map((submission) => submission.creationTimeSeconds));
			const existing = records.find((record) => record.id === run.id);
			if (existing && existing.lastSubmission >= lastSubmission) {
				if (!existing.contestDate) {
					existing.contestDate = contestDate;
					added++;
				}
				if (Number.isFinite(existing.performance) || existing.unavailableReason === "unrated contest") continue;
			}
			try {
				const [standingsResult, ratingChangesResult] = await Promise.allSettled([
					getApiResult("contest.standings", { contestId: String(run.contestId) }),
					getApiResult("contest.ratingChanges", { contestId: String(run.contestId) }),
				]);
				const standings = standingsResult.status === "fulfilled" ? standingsResult.value : null;
				const ratingChanges = ratingChangesResult.status === "fulfilled" ? ratingChangesResult.value : null;
				const runSummary = run.summary;
				const estimatedRank = standings ? estimateVirtualRank(runSummary, standings) : null;
				const performance = standings && ratingChanges ? estimateVirtualPerformance(estimatedRank, ratingChanges) : null;
				const unavailableReason = !standings
					? "standings unavailable"
					: !ratingChanges || !ratingChanges.length
						? "unrated contest"
						: "performance unavailable";
				const record = {
					id: run.id,
					contestId: run.contestId,
					contestName: contest.name,
					contestDate,
					startedAt: run.startedAt || Math.floor(run.submissions[0].creationTimeSeconds),
					lastSubmission,
					solved: runSummary.solved,
					problemCount: standings?.problems.length ?? null,
					estimatedRank,
					performance,
					unavailableReason: performance === null ? unavailableReason : null,
				};
				const previousIndex = records.findIndex((item) => item.id === record.id);
				if (previousIndex >= 0) records[previousIndex] = record;
				else records.push(record);
				if (performance === null) unavailable++;
				added++;
			} catch {
				const runSummary = run.summary;
				const record = {
					id: run.id,
					contestId: run.contestId,
					contestName: contest.name,
					contestDate,
					startedAt: run.startedAt || Math.floor(run.submissions[0].creationTimeSeconds),
					lastSubmission,
					solved: runSummary.solved,
					problemCount: null,
					estimatedRank: null,
					performance: null,
					unavailableReason: "contest data unavailable",
				};
				const previousIndex = records.findIndex((item) => item.id === record.id);
				if (previousIndex >= 0) records[previousIndex] = record;
				else records.push(record);
				unavailable++;
				added++;
			}
		}
		records = recalculateVirtualRatings(records);
		const saved = saveVirtualRecords(handle, records);
		const statusText = `Scanned ${scannedCount.toLocaleString()} submissions; found ${matchingRuns.length} Div. 1 runs before 2024 from ${virtualSubmissionCount.toLocaleString()} submissions. ${added} updated; ${unavailable} without an estimate.`;
		renderVirtualRating(handle, records, saved ? statusText : `${statusText} Browser storage is unavailable.`);
	} catch (error) {
		const reason = error instanceof TypeError
			? `Request or data error: ${error.message}`
			: error.message;
		renderVirtualRating(handle, records, `Virtual sync paused: ${reason}`);
	}
}

async function search(handle) {
	const normalizedHandle = handle.trim();
	if (!normalizedHandle) {
		input.focus();
		return;
	}
	setLoading(true);
	setMessage("Looking up this Codeforces handle...", "info");

	try {
		const user = await getApiResult("user.info", { handles: normalizedHandle });
		rememberHandle(user[0].handle);
		syncHandleInputs(input, user[0].handle);
		renderProfile(user[0].handle);
	} catch (error) {
		profilePanel.hidden = true;
		welcomePanel.hidden = false;
		const notFound = /not found|not exist/i.test(error.message);
		const networkError = error instanceof TypeError;
		const errorMessage = notFound
			? `No Codeforces user found for “${normalizedHandle}”. Check the spelling and try again.`
			: networkError
				? "Could not reach the Codeforces API. Check your connection and try again."
				: error.message;
		setMessage(errorMessage, "error");
		if (!archiveView.hidden) archiveHandleStatus.textContent = errorMessage;
	} finally {
		setLoading(false);
	}
}

form.addEventListener("submit", (event) => {
	event.preventDefault();
	showView("profile");
	search(input.value);
});

document.querySelectorAll(".nav-tab").forEach((tab) => {
	tab.addEventListener("click", () => showView(tab.dataset.view));
});

archiveSearch.addEventListener("input", renderDivisionOneContests);
archiveYear.addEventListener("change", renderDivisionOneContests);
archiveCompletionFilter.addEventListener("change", renderDivisionOneContests);
archiveHandleForm.addEventListener("submit", (event) => {
	event.preventDefault();
	search(archiveHandleInput.value);
});

input.addEventListener("input", () => syncHandleInputs(input, input.value));
archiveHandleInput.addEventListener("input", () => syncHandleInputs(archiveHandleInput, archiveHandleInput.value));

document.querySelectorAll("[data-example]").forEach((button) => {
	button.addEventListener("click", () => {
		input.value = button.dataset.example;
		syncHandleInputs(input, input.value);
		search(button.dataset.example);
	});
});

recentHandlesList.replaceChildren(...loadRecentHandles().map((handle) => {
	const option = document.createElement("option");
	option.value = handle;
	return option;
}));

virtualChartCanvas.addEventListener("pointermove", showVirtualChartTooltip);
virtualChartCanvas.addEventListener("pointerleave", () => { virtualChartTooltip.hidden = true; });
window.addEventListener("resize", () => {
	if (!profilePanel.hidden && activeVirtualRecords.length) drawVirtualRatingChart(activeVirtualRecords);
});

