const API_BASE = "https://codeforces.com/api";
const form = document.querySelector("#search-form");
const input = document.querySelector("#handle-input");
const searchButton = document.querySelector("#search-button");
const message = document.querySelector("#search-message");
const welcomePanel = document.querySelector("#welcome-panel");
const profilePanel = document.querySelector("#profile-panel");
const chartCanvas = document.querySelector("#rating-chart");
const chartWrap = document.querySelector("#chart-wrap");
const chartTooltip = document.querySelector("#chart-tooltip");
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
let activeRatings = [];
let activeVirtualRecords = [];
let divisionOneContests = null;

const archiveStart = Date.UTC(2016, 0, 1) / 1000;
const archiveEnd = Date.UTC(2024, 0, 1) / 1000;
const virtualRatingStart = 1500;
const virtualSubmissionPageSize = 10000;

function colorForRating(rating) {
	if (rating >= 2400) return "#e94f35";
	if (rating >= 2100) return "#f08c22";
	if (rating >= 1900) return "#a54ac2";
	if (rating >= 1600) return "#3977d5";
	if (rating >= 1400) return "#03a89e";
	if (rating >= 1200) return "#299447";
	return "#87918b";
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

function relativeTime(timestamp) {
	const seconds = Math.max(0, Math.floor(Date.now() / 1000 - timestamp));
	if (seconds < 60) return "just now";
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
	if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
	return formatDate(timestamp, { month: "short", day: "numeric" });
}

async function getApiResult(method, parameters) {
	const query = new URLSearchParams(parameters);
	const response = await fetch(`${API_BASE}/${method}?${query}`);
	const result = await response.json().catch(() => null);
	if (!response.ok) throw new Error(result?.comment || `Codeforces returned HTTP ${response.status}.`);
	if (result.status !== "OK") throw new Error(result.comment || "Codeforces could not complete this request.");
	return result.result;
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
}

function renderDivisionOneContests() {
	if (!divisionOneContests) return;
	const query = archiveSearch.value.trim().toLocaleLowerCase();
	const selectedYear = archiveYear.value;
	const filtered = divisionOneContests.filter((contest) => {
		const year = new Date(contest.startTimeSeconds * 1000).getUTCFullYear();
		return (selectedYear === "all" || year === Number(selectedYear)) && contest.name.toLocaleLowerCase().includes(query);
	});
	archiveCount.textContent = `${filtered.length.toLocaleString()} of ${divisionOneContests.length.toLocaleString()} contests`;
	archiveState.hidden = filtered.length > 0;
	archiveRows.innerHTML = "";
	if (!filtered.length) {
		archiveState.textContent = "No Division 1 contests match these filters.";
		return;
	}
	archiveRows.innerHTML = filtered.map((contest) => {
		const date = new Date(contest.startTimeSeconds * 1000);
		const dateText = date.toISOString().slice(0, 10);
		const year = date.getUTCFullYear();
		return `<tr>
			<td><a href="https://codeforces.com/contest/${encodeURIComponent(contest.id)}" target="_blank" rel="noreferrer">${escapeHtml(contest.name)}</a></td>
			<td>${dateText}</td>
			<td><span class="contest-type">${escapeHtml(contest.type || "CF")}</span><span class="contest-year">${year}</span></td>
		</tr>`;
	}).join("");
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
			.filter((contest) => contest.startTimeSeconds >= archiveStart && contest.startTimeSeconds < archiveEnd && /\bdiv(?:ision)?\.?\s*1\b/i.test(contest.name))
			.sort((first, second) => second.startTimeSeconds - first.startTimeSeconds);
		for (let year = 2016; year <= 2023; year++) {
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
}

function setMessage(text, kind = "error") {
	message.textContent = text;
	message.dataset.kind = kind;
}

function renderProfile(user, ratings, submissions, secondaryErrors) {
	const rank = user.rank || "unrated";
	const currentRating = Number.isFinite(user.rating) ? user.rating : null;
	const maxRating = Number.isFinite(user.maxRating) ? user.maxRating : null;
	const rankDot = document.querySelector(".rank-dot");
	const avatar = document.querySelector("#profile-avatar");
	const avatarFallback = document.querySelector("#avatar-fallback");
	const profileLink = document.querySelector("#profile-link");

	document.querySelector("#profile-handle").textContent = user.handle;
	document.querySelector("#profile-rank").textContent = rank;
	document.querySelector("#profile-city").textContent = [user.city, user.country].filter(Boolean).join(", ") || "Codeforces member";
	document.querySelector("#profile-rating").textContent = currentRating ?? "Unrated";
	document.querySelector("#rating-caption").textContent = currentRating === null ? "No rated contests" : rank;
	document.querySelector("#profile-max-rating").textContent = maxRating ?? "-";
	document.querySelector("#profile-max-rank").textContent = user.maxRank ? `peak ${user.maxRank}` : "peak rank";
	document.querySelector("#profile-contest-count").textContent = ratings.length.toLocaleString();
	document.querySelector("#profile-contribution").textContent = Number(user.contribution || 0).toLocaleString();
	document.querySelector("#profile-registered").textContent = user.registrationTimeSeconds ? formatDate(user.registrationTimeSeconds, { year: "numeric" }) : "-";
	document.querySelector("#profile-updated").textContent = `UPDATED ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date())}`;

	rankDot.style.backgroundColor = colorForRating(currentRating ?? 0);
	document.querySelector("#profile-rank").style.color = colorForRating(currentRating ?? 0);
	document.querySelector("#profile-rating").style.color = colorForRating(currentRating ?? 0);
	document.querySelector("#profile-max-rating").style.color = colorForRating(maxRating ?? 0);
	profileLink.href = `https://codeforces.com/profile/${encodeURIComponent(user.handle)}`;
	document.querySelector("#all-submissions-link").href = `https://codeforces.com/submissions/${encodeURIComponent(user.handle)}`;
	avatar.alt = `${user.handle} profile photo`;
	avatar.onerror = () => {
		avatar.hidden = true;
		avatar.alt = "";
		avatarFallback.hidden = false;
	};
	avatarFallback.textContent = user.handle.slice(0, 2).toUpperCase();
	avatarFallback.hidden = Boolean(user.titlePhoto);
	avatar.hidden = !user.titlePhoto;
	if (user.titlePhoto) avatar.src = user.titlePhoto;

	welcomePanel.hidden = true;
	profilePanel.hidden = false;
	renderRatingChart(ratings);
	renderContests(ratings);
	renderSubmissions(submissions.slice(0, 8));
	renderVirtualRating(user.handle, loadVirtualRecords(user.handle), "Scanning full submission history...");
	syncVirtualRating(user.handle);
	if (secondaryErrors.length) setMessage(`Profile loaded, but ${secondaryErrors.join(" and ")} could not be fetched.`, "info");
	else setMessage("");
}

function renderContests(ratings) {
	const tbody = document.querySelector("#contest-rows");
	const empty = document.querySelector("#contest-empty");
	const ordered = [...ratings].reverse();
	document.querySelector("#contest-summary").textContent = `${ratings.length} rated ${ratings.length === 1 ? "contest" : "contests"}`;
	tbody.innerHTML = "";
	empty.hidden = ordered.length > 0;
	if (!ordered.length) return;

	tbody.innerHTML = ordered.map((contest) => {
		const changeClass = contest.newRating > contest.oldRating ? "positive" : contest.newRating < contest.oldRating ? "negative" : "";
		const delta = contest.newRating - contest.oldRating;
		const contestUrl = `https://codeforces.com/contest/${encodeURIComponent(contest.contestId)}`;
		return `<tr>
			<td><a href="${contestUrl}" target="_blank" rel="noreferrer">${escapeHtml(contest.contestName)}</a></td>
			<td>${escapeHtml(formatDate(contest.ratingUpdateTimeSeconds))}</td>
			<td>${Number(contest.rank).toLocaleString()}</td>
			<td class="${changeClass}">${delta > 0 ? "+" : ""}${delta}</td>
			<td>${contest.newRating}</td>
		</tr>`;
	}).join("");
}

function verdictPresentation(submission) {
	if (submission.verdict === "OK") return ["Accepted", "accepted"];
	if (!submission.verdict) return ["In queue", ""];
	if (submission.verdict === "TESTING") return ["Testing", ""];
	return [submission.verdict.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()), "failed"];
}

function renderSubmissions(submissions) {
	const tbody = document.querySelector("#submission-rows");
	const empty = document.querySelector("#submission-empty");
	tbody.innerHTML = "";
	empty.hidden = submissions.length > 0;
	if (!submissions.length) return;

	tbody.innerHTML = submissions.map((submission) => {
		const problem = submission.problem || {};
		const title = [problem.contestId, problem.index, problem.name].filter(Boolean).join(" · ") || "Unknown problem";
		const problemUrl = problem.contestId && problem.index
			? `https://codeforces.com/problemset/problem/${encodeURIComponent(problem.contestId)}/${encodeURIComponent(problem.index)}`
			: `https://codeforces.com/submissions/${encodeURIComponent(submission.author?.members?.[0]?.handle || "")}`;
		const [verdict, verdictClass] = verdictPresentation(submission);
		return `<tr>
			<td><a href="${problemUrl}" target="_blank" rel="noreferrer">${escapeHtml(title)}</a></td>
			<td><span class="verdict ${verdictClass}">${escapeHtml(verdict)}</span></td>
			<td>${escapeHtml(submission.programmingLanguage || "-")}</td>
			<td>${escapeHtml(relativeTime(submission.creationTimeSeconds))}</td>
		</tr>`;
	}).join("");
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
	return `cf-scope-virtual-checkpoint:${handle.toLocaleLowerCase()}`;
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

async function scanVirtualSubmissions(handle, onProgress) {
	const checkpoint = loadVirtualCheckpoint(handle);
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
	const ordered = [...records].sort((first, second) => first.startedAt - second.startedAt || first.id.localeCompare(second.id));
	activeVirtualRecords = ordered;
	status.textContent = statusText;
	summary.textContent = `${ordered.length} ${ordered.length === 1 ? "run" : "runs"} · starts at 1500`;
	virtualChartCanvas.hidden = ordered.length === 0;
	empty.hidden = ordered.length > 0;
	virtualChartWrap.hidden = ordered.length === 0;
	virtualChartCanvas.setAttribute("aria-label", "Estimated virtual rating history chart");
	if (ordered.length) drawVirtualRatingChart(ordered);
	tbody.innerHTML = ordered.slice().reverse().map((record) => {
		const contestUrl = `https://codeforces.com/contest/${encodeURIComponent(record.contestId)}`;
		const changeClass = record.change > 0 ? "positive" : record.change < 0 ? "negative" : "";
		return `<tr>
			<td><a href="${contestUrl}" target="_blank" rel="noreferrer">${escapeHtml(record.contestName)}</a></td>
			<td>${new Date(record.startedAt * 1000).toISOString().slice(0, 10)}</td>
			<td>${record.solved} / ${record.problemCount}</td>
			<td>${record.estimatedRank.toLocaleString()}</td>
			<td>${record.performance}</td>
			<td class="${changeClass}">${record.change > 0 ? "+" : ""}${record.change}</td>
			<td>${record.ratingAfter}</td>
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
	const values = [virtualRatingStart, ...records.flatMap((record) => [record.performance, record.ratingAfter])];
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
	for (let tick = minimum; tick <= maximum; tick += 200) {
		const y = pointY(tick);
		context.beginPath();
		context.strokeStyle = "#e4e8ec";
		context.moveTo(padding.left, y);
		context.lineTo(width - padding.right, y);
		context.stroke();
		context.fillStyle = "#777";
		context.fillText(String(tick), padding.left - 9, y);
	}
	context.beginPath();
	valuesWithStart.forEach((rating, index) => {
		if (index === 0) context.moveTo(pointX(index), pointY(rating));
		else context.lineTo(pointX(index), pointY(rating));
	});
	context.strokeStyle = "#3b5998";
	context.lineWidth = 2;
	context.lineJoin = "round";
	context.lineCap = "round";
	context.stroke();
	valuesWithStart.forEach((rating, index) => {
		context.beginPath();
		context.arc(pointX(index) + (index ? 4 : 0), pointY(rating), index === 0 ? 3 : 4, 0, Math.PI * 2);
		context.fillStyle = index === 0 ? "#999" : "#3b5998";
		context.fill();
		if (index) {
			context.strokeStyle = "#fff";
			context.lineWidth = 2;
			context.stroke();
		}
	});
	records.forEach((record, index) => {
		context.beginPath();
		context.arc(pointX(index + 1) - 4, pointY(record.performance), 4, 0, Math.PI * 2);
		context.fillStyle = "#dc8733";
		context.fill();
		context.strokeStyle = "#fff";
		context.lineWidth = 2;
		context.stroke();
	});
	const firstDate = records[0].startedAt * 1000;
	const lastDate = records[records.length - 1].startedAt * 1000;
	context.textAlign = "center";
	context.fillStyle = "#777";
	context.fillText("START · 1500", pointX(0), height - 10);
	context.fillText(new Date(firstDate).toISOString().slice(0, 10), pointX(1), height - 10);
	if (records.length > 1) {
		context.fillText(new Date(lastDate).toISOString().slice(0, 10), pointX(valuesWithStart.length - 1), height - 10);
	}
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
	virtualChartTooltip.textContent = `${record.contestName}\nVirtual date: ${virtualDate}\nPerformance: ${record.performance}\nRating: ${record.ratingBefore} → ${record.ratingAfter} (${change})`;
	virtualChartTooltip.hidden = false;
	virtualChartTooltip.style.left = `${Math.max(4, Math.min(rect.width - virtualChartTooltip.offsetWidth - 4, x + 12))}px`;
	virtualChartTooltip.style.top = `${Math.max(4, Math.min(rect.height - virtualChartTooltip.offsetHeight - 4, y + 12))}px`;
}

async function syncVirtualRating(handle) {
	let records = loadVirtualRecords(handle);
	renderVirtualRating(handle, records, "Scanning full submission history...");
	try {
		const { submissions, scannedCount } = await scanVirtualSubmissions(handle, (count) => {
			renderVirtualRating(handle, records, `Scanning submissions · ${count.toLocaleString()} checked...`);
		});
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
			.filter((contest) => contest.startTimeSeconds >= archiveStart && contest.startTimeSeconds < archiveEnd && /\bdiv(?:ision)?\.?\s*1\b/i.test(contest.name))
			.map((contest) => [contest.id, contest]));
		let added = 0;
		let failed = 0;
		for (const run of runs.values()) {
			const contest = eligibleContests.get(Number(run.contestId));
			if (!contest) continue;
			const lastSubmission = Math.max(...run.submissions.map((submission) => submission.creationTimeSeconds));
			const existing = records.find((record) => record.id === run.id);
			if (existing && existing.lastSubmission >= lastSubmission) continue;
			try {
				const [standings, ratingChanges] = await Promise.all([
					getApiResult("contest.standings", { contestId: String(run.contestId) }),
					getApiResult("contest.ratingChanges", { contestId: String(run.contestId) }),
				]);
				const runSummary = summarizeVirtualRun(run.submissions);
				const estimatedRank = estimateVirtualRank(runSummary, standings);
				const performance = estimateVirtualPerformance(estimatedRank, ratingChanges);
				if (performance === null) {
					failed++;
					continue;
				}
				const record = {
					id: run.id,
					contestId: run.contestId,
					contestName: contest.name,
					startedAt: run.startedAt || Math.floor(run.submissions[0].creationTimeSeconds),
					lastSubmission,
					solved: runSummary.solved,
					problemCount: standings.problems.length,
					estimatedRank,
					performance,
				};
				const previousIndex = records.findIndex((item) => item.id === record.id);
				if (previousIndex >= 0) records[previousIndex] = record;
				else records.push(record);
				added++;
			} catch {
				failed++;
			}
		}
		records = recalculateVirtualRatings(records);
		const saved = saveVirtualRecords(handle, records);
		const statusText = failed
			? `${added} run${added === 1 ? "" : "s"} updated; ${failed} could not be estimated.`
			: added
				? `${added} virtual run${added === 1 ? "" : "s"} synced. History is saved in this browser.`
				: "No new runs found. History is saved in this browser.";
		renderVirtualRating(handle, records, saved ? statusText : `${statusText} Browser storage is unavailable.`);
	} catch {
		renderVirtualRating(handle, records, "Could not sync virtual results. Check your connection and search again.");
	}
}

function renderRatingChart(ratings) {
	activeRatings = ratings;
	document.querySelector("#rating-summary").textContent = ratings.length ? `${ratings.length} rated contests` : "No contest data yet";
	document.querySelector("#chart-range").textContent = ratings.length ? `${ratings[0].newRating} → ${ratings[ratings.length - 1].newRating}` : "";
	chartCanvas.hidden = ratings.length === 0;
	document.querySelector("#chart-empty").hidden = ratings.length > 0;
	chartTooltip.hidden = true;
	if (ratings.length) drawRatingChart();
}

function drawRatingChart() {
	const bounds = chartWrap.getBoundingClientRect();
	if (!bounds.width || !activeRatings.length) return;
	const ratio = window.devicePixelRatio || 1;
	chartCanvas.width = Math.round(bounds.width * ratio);
	chartCanvas.height = Math.round(bounds.height * ratio);
	const context = chartCanvas.getContext("2d");
	context.setTransform(ratio, 0, 0, ratio, 0, 0);

	const width = bounds.width;
	const height = bounds.height;
	const padding = { top: 14, right: 12, bottom: 29, left: 45 };
	const plotWidth = width - padding.left - padding.right;
	const plotHeight = height - padding.top - padding.bottom;
	const values = activeRatings.flatMap((contest) => [contest.oldRating, contest.newRating]);
	let minimum = Math.floor(Math.min(...values) / 200) * 200;
	let maximum = Math.ceil(Math.max(...values) / 200) * 200;
	if (maximum - minimum < 600) {
		const midpoint = (maximum + minimum) / 2;
		minimum = Math.max(0, Math.floor((midpoint - 300) / 200) * 200);
		maximum = minimum + 600;
	}
	const pointX = (index) => padding.left + (activeRatings.length === 1 ? plotWidth / 2 : (index / (activeRatings.length - 1)) * plotWidth);
	const pointY = (rating) => padding.top + ((maximum - rating) / (maximum - minimum)) * plotHeight;

	context.clearRect(0, 0, width, height);
	context.font = "10px 'DM Mono', monospace";
	context.textBaseline = "middle";
	context.textAlign = "right";
	for (let tick = minimum; tick <= maximum; tick += 200) {
		const y = pointY(tick);
		context.beginPath();
		context.strokeStyle = "#edf0ec";
		context.lineWidth = 1;
		context.moveTo(padding.left, y);
		context.lineTo(width - padding.right, y);
		context.stroke();
		context.fillStyle = "#89948d";
		context.fillText(String(tick), padding.left - 9, y);
	}

	const dates = [activeRatings[0], activeRatings[Math.floor((activeRatings.length - 1) / 2)], activeRatings[activeRatings.length - 1]];
	const dateIndices = [0, Math.floor((activeRatings.length - 1) / 2), activeRatings.length - 1];
	context.textAlign = "center";
	dates.forEach((contest, index) => {
		context.fillStyle = "#89948d";
		context.fillText(formatDate(contest.ratingUpdateTimeSeconds, { month: "short", year: "2-digit" }), pointX(dateIndices[index]), height - 10);
	});

	context.beginPath();
	activeRatings.forEach((contest, index) => {
		const x = pointX(index);
		const y = pointY(contest.newRating);
		if (index === 0) context.moveTo(x, y);
		else context.lineTo(x, y);
	});
	context.strokeStyle = "#0e7c66";
	context.lineWidth = 2;
	context.lineJoin = "round";
	context.lineCap = "round";
	context.stroke();

	const last = activeRatings[activeRatings.length - 1];
	context.beginPath();
	context.arc(pointX(activeRatings.length - 1), pointY(last.newRating), 4, 0, Math.PI * 2);
	context.fillStyle = colorForRating(last.newRating);
	context.fill();
	context.strokeStyle = "#fff";
	context.lineWidth = 2;
	context.stroke();
}

function showChartTooltip(event) {
	if (!activeRatings.length) return;
	const rect = chartCanvas.getBoundingClientRect();
	const x = event.clientX - rect.left;
	const padding = 45;
	const plotWidth = rect.width - padding - 12;
	const index = activeRatings.length === 1 ? 0 : Math.round(Math.max(0, Math.min(1, (x - padding) / plotWidth)) * (activeRatings.length - 1));
	const contest = activeRatings[index];
	chartTooltip.textContent = `${contest.newRating} · ${contest.contestName}`;
	chartTooltip.hidden = false;
	chartTooltip.style.left = `${Math.max(4, Math.min(rect.width - chartTooltip.offsetWidth - 4, x + 10))}px`;
	chartTooltip.style.top = "5px";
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
		const canonicalHandle = user[0].handle;
		const requests = await Promise.allSettled([
			getApiResult("user.rating", { handle: canonicalHandle }),
			getApiResult("user.status", { handle: canonicalHandle, from: "1", count: "8" }),
		]);
		const secondaryErrors = [];
		const ratings = requests[0].status === "fulfilled" ? requests[0].value : (secondaryErrors.push("contest history"), []);
		const submissions = requests[1].status === "fulfilled" ? requests[1].value : (secondaryErrors.push("recent submissions"), []);
		renderProfile(user[0], ratings, submissions, secondaryErrors);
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

document.querySelectorAll("[data-example]").forEach((button) => {
	button.addEventListener("click", () => {
		input.value = button.dataset.example;
		search(button.dataset.example);
	});
});

chartCanvas.addEventListener("pointermove", showChartTooltip);
chartCanvas.addEventListener("pointerleave", () => { chartTooltip.hidden = true; });
virtualChartCanvas.addEventListener("pointermove", showVirtualChartTooltip);
virtualChartCanvas.addEventListener("pointerleave", () => { virtualChartTooltip.hidden = true; });
window.addEventListener("resize", () => {
	if (!profilePanel.hidden && activeRatings.length) drawRatingChart();
	if (!profilePanel.hidden && activeVirtualRecords.length) drawVirtualRatingChart(activeVirtualRecords);
});

