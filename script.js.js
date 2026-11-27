/*
  QuantumAnimeverse
  Anime catalogue: AniList public GraphQL API (no API key for public reads).
  Community backend: Supabase. Configure SUPABASE_URL and SUPABASE_ANON_KEY below
  and run the SQL setup supplied with the project instructions to enable cloud posts.
  Without Supabase configuration, community data is saved locally in this browser only.
*/

"use strict";

// 1) SUPABASE CONFIGURATION
// Get these from Supabase Project Settings -> API. Use the publishable/anon key only.
// Never paste a service_role/secret key into browser JavaScript.

const SUPABASE_URL = "https://hcvzdrezkwdhgkzitiup.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhjdnpkcmV6a3dkaGdreml0aXVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3Njk5NzQsImV4cCI6MjExMTM0NTk3NH0.3j6d5mJhL0zMQaAdKSKaYFLIr8hLJmI0e3ait64c9sg";

const ANILIST_API = "https://graphql.anilist.co";
const STORAGE = {
  list: "qav_community_watchlist_v1",
  localPosts: "qav_local_posts_v1",
  localComments: "qav_local_comments_v1",
  localVotes: "qav_local_votes_v1",
  localName: "qav_local_name_v1"
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  supabase: null,
  cloudEnabled: false,
  user: null,
  accountMode: "signin",
  animePage: 1,
  animeHasNext: true,
  animeLoading: false,
  currentGenre: "",
  currentSort: "TRENDING_DESC",
  animeSearchText: "",
  animeResults: [],
  watchlist: readJSON(STORAGE.list, []),
  watchlistFilter: "All",
  feedMode: "latest",
  feedPosts: [],
  commentCache: new Map(),
  voteCache: new Map(),
  activeAnime: null,
  activeCharacter: null,
  toastTimer: null
};

function readJSON(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch (error) {
    console.warn(`Could not read ${key} from local storage:`, error);
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error(`Could not save ${key}:`, error);
    showToast("Browser storage is unavailable or full.", true);
  }
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function cleanText(value = "", max = 3000) {
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

function getAnimeTitle(anime) {
  return anime?.title?.english || anime?.title?.romaji || anime?.title?.native || "Untitled anime";
}

function formatDate(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "Just now";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
}

function showToast(message, isError = false) {
  const region = $("#toastRegion");
  if (!region) return;
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " error" : ""}`;
  toast.textContent = message;
  region.appendChild(toast);
  window.setTimeout(() => toast.remove(), 3800);
}

function setStatus(element, message, type = "") {
  if (!element) return;
  element.textContent = message;
  element.className = `form-status${type ? ` ${type}` : ""}`;
}

function getInitials(name = "A") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || "A").slice(0, 2)).toUpperCase();
}

function localUserName() {
  return cleanText(localStorage.getItem(STORAGE.localName) || $("#localDisplayName")?.value || "AnimeFan", 24) || "AnimeFan";
}

function configureSupabase() {
  const configured = SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("YOUR_") &&
    SUPABASE_ANON_KEY.length > 20 &&
    !SUPABASE_ANON_KEY.includes("YOUR_");

  if (!configured) {
    state.cloudEnabled = false;
    updateConnectionUI();
    return;
  }

  

  try {
    state.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    state.cloudEnabled = true;
    state.supabase.auth.getSession().then(({ data, error }) => {
      if (error) throw error;
      state.user = data.session?.user || null;
      updateAccountUI();
      loadCommunity();
    }).catch(error => {
      console.error("Supabase session error:", error);
      showToast("Could not restore your cloud session.", true);
    });

    state.supabase.auth.onAuthStateChange((_event, session) => {
      state.user = session?.user || null;
      updateAccountUI();
      loadCommunity();
    });
  } catch (error) {
    console.error("Supabase setup error:", error);
    state.cloudEnabled = false;
    updateConnectionUI();
  }
}

function updateConnectionUI() {
  const badge = $("#connectionBadge");
  const localNameWrap = $("#localNameWrap");
  if (state.cloudEnabled) {
    badge?.classList.add("cloud");
    if (badge) badge.innerHTML = '<span class="status-dot"></span> Cloud community';
    if (localNameWrap) localNameWrap.classList.toggle("hidden", Boolean(state.user));
  } else {
    badge?.classList.remove("cloud");
    if (badge) badge.innerHTML = '<span class="status-dot"></span> Local demo';
    if (localNameWrap) localNameWrap.classList.remove("hidden");
  }
}

function updateAccountUI() {
  const button = $("#accountButton");
  const heading = $("#composerHeading");
  const subheading = $("#composerSubheading");
  const avatar = $("#composerAvatar");
  const userName = state.user?.user_metadata?.display_name || state.user?.email?.split("@")[0] || "AnimeFan";

  if (state.cloudEnabled && state.user) {
    if (button) button.textContent = "Sign out";
    if (heading) heading.textContent = `Welcome, ${userName}`;
    if (subheading) subheading.textContent = "Share your take with the cloud community.";
    if (avatar) avatar.textContent = getInitials(userName);
  } else {
    if (button) button.textContent = "Sign in";
    if (heading) heading.textContent = "Start a conversation";
    if (subheading) subheading.textContent = state.cloudEnabled ? "Sign in to publish to the community." : "Demo mode: posts stay in this browser.";
    if (avatar) avatar.textContent = "Y";
  }

  updateConnectionUI();
}

async function anilistRequest(query, variables = {}) {
  const response = await fetch(ANILIST_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables })
  });
  if (response.status === 429) throw new Error("AniList rate limit reached. Wait a little and try again.");
  if (!response.ok) throw new Error(`AniList returned HTTP ${response.status}.`);
  const result = await response.json();
  if (result.errors?.length) throw new Error(result.errors[0].message || "AniList query failed.");
  if (!result.data) throw new Error("AniList returned no data.");
  return result.data;
}

const ANIME_QUERY = `
query ($page: Int, $search: String, $genre: String, $sort: [MediaSort]) {
  Page(page: $page, perPage: 18) {
    pageInfo { hasNextPage total }
    media(type: ANIME, search: $search, genre: $genre, sort: $sort, isAdult: false) {
      id
      title { romaji english native }
      coverImage { large extraLarge }
      averageScore
      seasonYear
      format
      episodes
      genres
    }
  }
}`;

const ANIME_DETAIL_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    title { romaji english native }
    description(asHtml: false)
    coverImage { large extraLarge }
    averageScore seasonYear episodes duration status format genres
    studios(isMain: true) { nodes { name } }
    characters(perPage: 12, sort: [ROLE, RELEVANCE]) {
      edges { role node { id name { full native } image { large } } }
    }
    recommendations(perPage: 8, sort: RATING_DESC) {
      nodes { mediaRecommendation { id title { romaji english } coverImage { large } averageScore } }
    }
  }
}`;

const CHARACTER_QUERY = `
query ($id: Int) {
  Character(id: $id) {
    id name { full native } image { large }
    description(asHtml: false)
    favourites
    media(perPage: 15, sort: POPULARITY_DESC) {
      nodes { id type title { romaji english } coverImage { large } }
    }
  }
}`;

async function loadAnime(reset = true) {
  if (state.animeLoading) return;
  if (reset) {
    state.animePage = 1;
    state.animeResults = [];
    $("#animeGrid").innerHTML = '<div class="loading-state">Finding anime for you…</div>';
    $("#animeStatus").textContent = "";
  }

  state.animeLoading = true;
  $("#loadMoreAnime").disabled = true;
  const variables = {
    page: state.animePage,
    search: state.animeSearchText || null,
    genre: state.currentGenre || null,
    sort: [state.currentSort]
  };

  try {
    const data = await anilistRequest(ANIME_QUERY, variables);
    const page = data.Page;
    state.animeHasNext = Boolean(page.pageInfo?.hasNextPage);
    state.animeResults = reset ? page.media : [...state.animeResults, ...page.media];
    renderAnimeGrid(state.animeResults, $("#animeGrid"));
    $("#loadMoreAnime").classList.toggle("hidden", !state.animeHasNext);
    $("#animeStatus").textContent = `${page.pageInfo?.total ?? state.animeResults.length} titles found`;
  } catch (error) {
    console.error("Anime loading error:", error);
    if (reset) $("#animeGrid").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}<br>Check your internet connection and retry.</div>`;
    $("#animeStatus").textContent = "";
  } finally {
    state.animeLoading = false;
    $("#loadMoreAnime").disabled = false;
  }
}

function renderAnimeGrid(animeList, container) {
  if (!Array.isArray(animeList) || animeList.length === 0) {
    container.innerHTML = '<div class="empty-state">No anime found. Try another title or genre.</div>';
    return;
  }
  container.innerHTML = animeList.map(anime => {
    const score = anime.averageScore ? (anime.averageScore / 10).toFixed(1) : "—";
    const title = getAnimeTitle(anime);
    return `
      <article class="anime-card" data-open-anime="${Number(anime.id)}" tabindex="0" role="button" aria-label="Open ${escapeHTML(title)}">
        <div class="poster-wrap">
          <img src="${escapeHTML(anime.coverImage?.large || "")}" alt="${escapeHTML(title)}" loading="lazy">
          <span class="rating-pill">★ ${score}</span>
        </div>
        <div class="card-body">
          <h3 class="card-title">${escapeHTML(title)}</h3>
          <div class="card-meta"><span>${escapeHTML(String(anime.seasonYear || "Year unknown"))}</span><span>${escapeHTML(anime.format || "ANIME")}</span></div>
          <div class="card-genres">${(anime.genres || []).slice(0, 3).map(escapeHTML).join(" · ")}</div>
        </div>
      </article>`;
  }).join("");
}

async function openAnimeDetails(id) {
  const modal = $("#animeModal");
  const content = $("#animeDetailContent");
  openModal(modal);
  content.innerHTML = '<div class="loading-state">Loading anime details…</div>';
  state.activeAnime = null;

  try {
    const data = await anilistRequest(ANIME_DETAIL_QUERY, { id: Number(id) });
    const anime = data.Media;
    if (!anime) throw new Error("Anime not found.");
    state.activeAnime = anime;
    renderAnimeDetails(anime);
  } catch (error) {
    console.error("Anime details error:", error);
    content.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

function isInWatchlist(id) {
  return state.watchlist.some(item => Number(item.id) === Number(id));
}

function renderAnimeDetails(anime) {
  const title = getAnimeTitle(anime);
  const studio = anime.studios?.nodes?.[0]?.name || "Not listed";
  const score = anime.averageScore ? `${(anime.averageScore / 10).toFixed(1)}/10` : "Not rated";
  const characters = anime.characters?.edges || [];
  const recommendations = (anime.recommendations?.nodes || []).map(item => item.mediaRecommendation).filter(Boolean);
  const saved = isInWatchlist(anime.id);

  $("#animeDetailContent").innerHTML = `
    <div class="detail-hero">
      <img class="detail-poster" src="${escapeHTML(anime.coverImage?.extraLarge || anime.coverImage?.large || "")}" alt="${escapeHTML(title)}">
      <div class="detail-info">
        <p class="eyebrow">ANIME PROFILE</p>
        <h2 id="animeModalTitle">${escapeHTML(title)}</h2>
        <p class="detail-native">${escapeHTML(anime.title?.native || "")}</p>
        <div class="detail-meta">
          <span class="meta-pill">★ ${escapeHTML(score)}</span>
          <span class="meta-pill">${escapeHTML(String(anime.seasonYear || "Year unknown"))}</span>
          <span class="meta-pill">${escapeHTML(anime.format || "Anime")}</span>
          <span class="meta-pill">${escapeHTML(anime.status || "Unknown")}</span>
        </div>
        <p class="detail-native">${escapeHTML(studio)} · ${escapeHTML(String(anime.episodes || "?"))} episodes · ${escapeHTML(String(anime.duration || "?"))} min/ep</p>
        <p class="detail-native">${(anime.genres || []).map(escapeHTML).join(" · ")}</p>
        <div class="detail-actions">
          <button class="button button-primary" id="watchlistToggle">${saved ? "✓ Saved to my list" : "+ Add to my list"}</button>
          <a class="button button-quiet" href="https://anilist.co/anime/${Number(anime.id)}" target="_blank" rel="noopener noreferrer">AniList page ↗</a>
        </div>
        <p class="detail-description">${escapeHTML(stripHtml(anime.description || "No synopsis available."))}</p>
      </div>
    </div>
    <section class="detail-section"><h3>Characters</h3><div class="character-grid">${characters.length ? characters.map(edge => `
      <article class="character-card" data-open-character="${Number(edge.node.id)}" role="button" tabindex="0">
        <img src="${escapeHTML(edge.node.image?.large || "")}" alt="${escapeHTML(edge.node.name?.full || "Character")}" loading="lazy">
        <p>${escapeHTML(edge.node.name?.full || "Unknown character")}</p><small>${escapeHTML(edge.role || "")}</small>
      </article>`).join("") : '<p class="comment-empty">No character data available.</p>'}</div></section>
    <section class="detail-section"><h3>Recommended anime</h3><div class="recommendation-grid">${recommendations.length ? recommendations.map(rec => `
      <article class="recommendation-card" data-open-anime="${Number(rec.id)}" role="button" tabindex="0">
        <img src="${escapeHTML(rec.coverImage?.large || "")}" alt="${escapeHTML(getAnimeTitle(rec))}" loading="lazy">
        <p>${escapeHTML(getAnimeTitle(rec))}</p>
      </article>`).join("") : '<p class="comment-empty">No recommendations available.</p>'}</div></section>
  `;
}

function stripHtml(value) {
  const box = document.createElement("div");
  box.textContent = String(value).replace(/<br\s*\/?\s*>/gi, "\n").replace(/<[^>]*>/g, " ");
  return box.textContent.replace(/\n{3,}/g, "\n\n").trim();
}

function addToWatchlist(anime) {
  if (!anime) return;
  const existing = state.watchlist.find(item => Number(item.id) === Number(anime.id));
  if (existing) {
    state.watchlist = state.watchlist.filter(item => Number(item.id) !== Number(anime.id));
    showToast("Removed from your list.");
  } else {
    state.watchlist.unshift({
      id: anime.id,
      title: anime.title,
      coverImage: anime.coverImage,
      averageScore: anime.averageScore,
      seasonYear: anime.seasonYear,
      format: anime.format,
      genres: anime.genres,
      status: "Plan to Watch"
    });
    showToast("Added to your list.");
  }
  writeJSON(STORAGE.list, state.watchlist);
  renderWatchlist();
  if (state.activeAnime?.id === anime.id) renderAnimeDetails(state.activeAnime);
}

function renderWatchlist() {
  const filtered = state.watchlist.filter(item => state.watchlistFilter === "All" || item.status === state.watchlistFilter);
  const grid = $("#watchlistGrid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state">${state.watchlist.length ? "No anime in this category yet." : "Your list is empty. Open an anime and save it to get started."}</div>`;
    return;
  }
  grid.innerHTML = filtered.map(anime => `
    <div class="watchlist-item">
      <article class="anime-card" data-open-anime="${Number(anime.id)}" role="button" tabindex="0">
        <div class="poster-wrap"><img src="${escapeHTML(anime.coverImage?.large || "")}" alt="${escapeHTML(getAnimeTitle(anime))}" loading="lazy"><span class="rating-pill">★ ${anime.averageScore ? (anime.averageScore / 10).toFixed(1) : "—"}</span></div>
        <div class="card-body"><h3 class="card-title">${escapeHTML(getAnimeTitle(anime))}</h3><div class="card-meta"><span>${escapeHTML(String(anime.seasonYear || ""))}</span><span>${escapeHTML(anime.format || "ANIME")}</span></div></div>
      </article>
      <div class="watchlist-status"><select data-watchlist-status="${Number(anime.id)}" aria-label="Status for ${escapeHTML(getAnimeTitle(anime))}">
        ${["Watching", "Completed", "Plan to Watch", "Dropped"].map(status => `<option value="${status}" ${anime.status === status ? "selected" : ""}>${status}</option>`).join("")}
      </select></div>
    </div>`).join("");
}

async function openCharacterDetails(id) {
  openModal($("#characterModal"));
  $("#characterDetailContent").innerHTML = '<div class="loading-state">Loading character profile…</div>';
  try {
    const data = await anilistRequest(CHARACTER_QUERY, { id: Number(id) });
    const character = data.Character;
    if (!character) throw new Error("Character not found.");
    state.activeCharacter = character;
    const appearances = (character.media?.nodes || []).filter(media => media.type === "ANIME");
    $("#characterDetailContent").innerHTML = `
      <div class="profile-layout">
        <img src="${escapeHTML(character.image?.large || "")}" alt="${escapeHTML(character.name?.full || "Character profile image")}">
        <div><p class="eyebrow">CHARACTER PROFILE</p><h2 id="characterModalTitle">${escapeHTML(character.name?.full || "Unknown")}</h2>
        <p class="detail-native">${escapeHTML(character.name?.native || "")}</p><p class="detail-native">♥ ${Number(character.favourites || 0).toLocaleString()} AniList favourites</p>
        <div class="profile-actions"><a class="button button-quiet" href="https://anilist.co/character/${Number(character.id)}" target="_blank" rel="noopener noreferrer">AniList profile ↗</a></div></div>
      </div>
      <section class="detail-section"><h3>About</h3><p class="profile-bio">${escapeHTML(stripHtml(character.description || "No character description available."))}</p></section>
      <section class="detail-section"><h3>Anime appearances</h3><div class="recommendation-grid">${appearances.length ? appearances.map(anime => `
        <article class="recommendation-card" data-open-anime="${Number(anime.id)}" role="button" tabindex="0"><img src="${escapeHTML(anime.coverImage?.large || "")}" alt="${escapeHTML(getAnimeTitle(anime))}" loading="lazy"><p>${escapeHTML(getAnimeTitle(anime))}</p></article>`).join("") : '<p class="comment-empty">No anime appearances listed.</p>'}</div></section>
      <section class="detail-section"><h3>Discuss this character</h3><button class="button button-primary" id="discussCharacter">Start a discussion</button></section>`;
  } catch (error) {
    console.error("Character profile error:", error);
    $("#characterDetailContent").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

function openModal(modal) {
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeModal(modal) {
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  if ($$(".modal").every(item => item.classList.contains("hidden"))) document.body.style.overflow = "";
}

function showView(name) {
  $$(".view-section").forEach(section => section.classList.toggle("active-view", section.id === `view-${name}`));
  $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === name));
  $(".main-nav")?.classList.remove("mobile-open");
  $("#mobileMenuButton")?.setAttribute("aria-expanded", "false");
  if (name === "watchlist") renderWatchlist();
  if (name === "community") loadCommunity();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------- COMMUNITY: cloud mode (Supabase) and local demo mode ----------
function localRead(key, fallback) { return readJSON(key, fallback); }
function localWrite(key, value) { writeJSON(key, value); }

function localPosts() {
  return localRead(STORAGE.localPosts, []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

async function loadCommunity() {
  const feed = $("#communityFeed");
  if (!feed) return;
  feed.innerHTML = '<div class="loading-state">Loading the conversation…</div>';
  try {
    let posts;
    if (state.cloudEnabled) {
      const { data, error } = await state.supabase.from("posts").select("*").order("created_at", { ascending: false }).limit(60);
      if (error) throw error;
      posts = data || [];
      const ids = posts.map(post => post.id);
      if (ids.length) {
        const { data: votes, error: voteError } = await state.supabase.from("post_votes").select("post_id,user_id,vote").in("post_id", ids);
        if (voteError) throw voteError;
        state.voteCache.clear();
        (votes || []).forEach(vote => {
          if (!state.voteCache.has(String(vote.post_id))) state.voteCache.set(String(vote.post_id), []);
          state.voteCache.get(String(vote.post_id)).push(vote);
        });
      } else state.voteCache.clear();
    } else {
      posts = localPosts();
    }
    state.feedPosts = posts;
    renderCommunityFeed();
  } catch (error) {
    console.error("Community load error:",{
      message:error.message,
      details:error.details,
      hin:error.hint,
      code: error.code});
    
    feed.innerHTML = '<div class="empty-state">Could not load the community feed. Check your Supabase tables, RLS policies and internet connection.</div>';
    $("#feedStatus").textContent = error.message || "Community connection error.";
  }
}

function getPostVoteCounts(post) {
  const votes = state.cloudEnabled
    ? (state.voteCache.get(String(post.id)) || [])
    : localRead(STORAGE.localVotes, []).filter(vote => String(vote.post_id) === String(post.id));
  return {
    support: votes.filter(vote => vote.vote === "support").length,
    oppose: votes.filter(vote => vote.vote === "oppose").length,
    mine: votes.find(vote => state.cloudEnabled ? vote.user_id === state.user?.id : vote.user_id === "local")?.vote || ""
  };
}

function renderCommunityFeed() {
  const feed = $("#communityFeed");
  const term = cleanText($("#feedSearch").value, 100).toLowerCase();
  let posts = [...state.feedPosts];
  if (state.feedMode === "debates") posts = posts.filter(post => post.post_type === "debate");
  if (state.feedMode === "discussions") posts = posts.filter(post => post.post_type !== "debate");
  if (term) posts = posts.filter(post => [post.title, post.body, post.anime_title, post.username, post.category].join(" ").toLowerCase().includes(term));
  $("#communityCount").textContent = String(state.feedPosts.length);

  if (!posts.length) {
    feed.innerHTML = '<div class="empty-state">No conversations match this view yet. Be the first to start one.</div>';
    return;
  }

  feed.innerHTML = posts.map(post => {
    const counts = getPostVoteCounts(post);
    const isDebate = post.post_type === "debate";
    const postId = escapeHTML(String(post.id));
    return `
      <article class="post-card" data-post-card="${postId}">
        <div class="post-top"><div class="post-avatar">${escapeHTML(getInitials(post.username))}</div><div><span class="post-author">${escapeHTML(post.username || "AnimeFan")}</span><span class="post-time">· ${escapeHTML(formatDate(post.created_at))}</span></div>
          <div class="post-badges"><span class="post-badge ${isDebate ? "debate" : ""}">${isDebate ? "DEBATE" : "DISCUSSION"}</span><span class="post-badge">${escapeHTML(post.category || "General")}</span></div></div>
        ${post.anime_title ? `<p class="post-anime">${escapeHTML(post.anime_title)}</p>` : ""}
        <h3 class="post-title">${escapeHTML(post.title)}</h3><p class="post-body">${escapeHTML(post.body)}</p>
        <div class="post-actions">
          <button class="post-action ${counts.mine === "support" ? "selected" : ""}" data-vote="support" data-post-id="${postId}">▲ ${isDebate ? "Agree" : "Support"} · ${counts.support}</button>
          <button class="post-action oppose ${counts.mine === "oppose" ? "selected" : ""}" data-vote="oppose" data-post-id="${postId}">▼ ${isDebate ? "Disagree" : "Challenge"} · ${counts.oppose}</button>
          <button class="post-action spacer" data-comments="${postId}">Comments</button>
        </div>
        <div class="comment-panel" id="comments-${postId}"><div class="comment-list" data-comment-list="${postId}"><span class="comment-empty">Open comments to load replies.</span></div>
          <form class="comment-form" data-comment-form="${postId}"><input name="comment" maxlength="1000" required placeholder="Add a thoughtful reply…" aria-label="Write a comment"><button type="submit">Reply</button></form>
        </div>
      </article>`;
  }).join("");
  $("#feedStatus").textContent = `${posts.length} conversation${posts.length === 1 ? "" : "s"}`;
}

async function createCommunityPost(formData) {
  const post = {
    title: cleanText(formData.get("title"), 120),
    body: cleanText(formData.get("body"), 3000),
    anime_title: cleanText(formData.get("anime_title"), 80),
    category: cleanText(formData.get("category"), 30),
    post_type: formData.get("post_type") === "debate" ? "debate" : "discussion"
  };
  if (!post.title || !post.body) throw new Error("Add both a title and your message.");

  if (state.cloudEnabled) {
    if (!state.user) throw new Error("Sign in before publishing to the shared community.");
    const username = cleanText(state.user.user_metadata?.display_name || state.user.email?.split("@")[0] || "AnimeFan", 24);
    const { data, error } = await state.supabase.from("posts").insert({ ...post, user_id: state.user.id, username }).select().single();
    if (error) throw error;
    state.feedPosts.unshift(data);
  } else {
    const username = cleanText($("#localDisplayName").value, 24) || "AnimeFan";
    localStorage.setItem(STORAGE.localName, username);
    const newPost = { ...post, id: `local-${Date.now()}-${Math.random().toString(16).slice(2)}`, username, user_id: "local", created_at: new Date().toISOString() };
    const posts = localPosts();
    posts.unshift(newPost);
    localWrite(STORAGE.localPosts, posts);
    state.feedPosts = posts;
  }
  renderCommunityFeed();
}

async function loadComments(postId) {
  const list = $(`[data-comment-list="${CSS.escape(String(postId))}"]`);
  if (!list) return;
  list.innerHTML = '<span class="comment-empty">Loading replies…</span>';
  try {
    let comments;
    if (state.cloudEnabled) {
      const { data, error } = await state.supabase.from("comments").select("*").eq("post_id", postId).order("created_at", { ascending: true });
      if (error) throw error;
      comments = data || [];
    } else {
      comments = localRead(STORAGE.localComments, []).filter(comment => String(comment.post_id) === String(postId)).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    }
    state.commentCache.set(String(postId), comments);
    renderComments(postId, comments);
  } catch (error) {
    console.error("Comments error:", error);
    list.innerHTML = '<span class="comment-empty">Could not load comments.</span>';
  }
}

function renderComments(postId, comments) {
  const list = $(`[data-comment-list="${CSS.escape(String(postId))}"]`);
  if (!list) return;
  if (!comments.length) {
    list.innerHTML = '<span class="comment-empty">No replies yet. Start the conversation.</span>';
    return;
  }
  list.innerHTML = comments.map(comment => `<div class="comment-item"><strong>${escapeHTML(comment.username || "AnimeFan")} · ${escapeHTML(formatDate(comment.created_at))}</strong><p>${escapeHTML(comment.body)}</p></div>`).join("");
}

async function createComment(postId, body) {
  const text = cleanText(body, 1000);
  if (!text) throw new Error("Write a reply first.");
  let comment;
  if (state.cloudEnabled) {
    if (!state.user) throw new Error("Sign in before replying to cloud posts.");
    const username = cleanText(state.user.user_metadata?.display_name || state.user.email?.split("@")[0] || "AnimeFan", 24);
    const { data, error } = await state.supabase.from("comments").insert({ post_id: Number(postId), user_id: state.user.id, username, body: text }).select().single();
    if (error) throw error;
    comment = data;
  } else {
    const comments = localRead(STORAGE.localComments, []);
    comment = { id: `local-comment-${Date.now()}`, post_id: postId, user_id: "local", username: localUserName(), body: text, created_at: new Date().toISOString() };
    comments.push(comment);
    localWrite(STORAGE.localComments, comments);
  }
  const current = state.commentCache.get(String(postId)) || [];
  state.commentCache.set(String(postId), [...current, comment]);
  renderComments(postId, state.commentCache.get(String(postId)));
}

async function castVote(postId, voteValue) {
  if (state.cloudEnabled) {
    if (!state.user) throw new Error("Sign in to vote in community debates.");
    const existing = (state.voteCache.get(String(postId)) || []).find(vote => vote.user_id === state.user.id);
    if (existing?.vote === voteValue) {
      const { error } = await state.supabase.from("post_votes").delete().eq("post_id", postId).eq("user_id", state.user.id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from("post_votes").upsert({ post_id: Number(postId), user_id: state.user.id, vote: voteValue }, { onConflict: "post_id,user_id" });
      if (error) throw error;
    }
  } else {
    const votes = localRead(STORAGE.localVotes, []);
    const index = votes.findIndex(vote => String(vote.post_id) === String(postId) && vote.user_id === "local");
    if (index >= 0 && votes[index].vote === voteValue) votes.splice(index, 1);
    else if (index >= 0) votes[index].vote = voteValue;
    else votes.push({ post_id: postId, user_id: "local", vote: voteValue });
    localWrite(STORAGE.localVotes, votes);
  }
  await loadCommunity();
}

// ---------- ACCOUNT MODAL ----------
function setAccountMode(mode) {
  state.accountMode = mode;
  const isSignup = mode === "signup";
  $("#accountModalTitle").textContent = isSignup ? "Create your account" : "Welcome back";
  $("#accountName").classList.toggle("hidden", !isSignup);
  $("#accountNameLabel").classList.toggle("hidden", !isSignup);
  $("#accountName").required = isSignup;
  $("#accountPassword").autocomplete = isSignup ? "new-password" : "current-password";
  $("#accountSubmit").textContent = isSignup ? "Create account" : "Sign in";
  $("#accountSwitchText").textContent = isSignup ? "Already have an account?" : "New to QuantumAnimeverse?";
  $("#accountModeToggle").textContent = isSignup ? "Sign in" : "Create account";
  setStatus($("#accountStatus"), "");
}

async function submitAccount(event) {
  event.preventDefault();
  if (!state.cloudEnabled) {
    setStatus($("#accountStatus"), "Cloud accounts are not configured yet. You can use local demo mode for now.", "error");
    return;
  }
  const email = cleanText($("#accountEmail").value, 254);
  const password = $("#accountPassword").value;
  const displayName = cleanText($("#accountName").value, 24);
  const submit = $("#accountSubmit");
  submit.disabled = true;
  setStatus($("#accountStatus"), "Connecting securely…");
  try {
    if (state.accountMode === "signup") {
      if (displayName.length < 2) throw new Error("Display name must contain at least 2 characters.");
      const { data, error } = await state.supabase.auth.signUp({ email, password, options: { data: { display_name: displayName } } });
      if (error) throw error;
      if (!data.session) {
        setStatus($("#accountStatus"), "Account created. Check your email for the confirmation link, then sign in.", "success");
      } else {
        state.user = data.user;
        setStatus($("#accountStatus"), "Account created successfully.", "success");
        window.setTimeout(() => closeModal($("#accountModal")), 700);
      }
    } else {
      const { data, error } = await state.supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      state.user = data.user;
      setStatus($("#accountStatus"), "Signed in successfully.", "success");
      updateAccountUI();
      window.setTimeout(() => closeModal($("#accountModal")), 500);
    }
  } catch (error) {
    console.error("Account error:", error);
    setStatus($("#accountStatus"), error.message || "Could not complete account request.", "error");
  } finally {
    submit.disabled = false;
  }
}

async function handleAccountButton() {
  if (state.cloudEnabled && state.user) {
    const { error } = await state.supabase.auth.signOut();
    if (error) showToast(error.message, true);
    else showToast("You have signed out.");
    return;
  }
  setAccountMode("signin");
  openModal($("#accountModal"));
}

// ---------- EVENT LISTENERS ----------
function attachEvents() {
  $$("[data-view]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
  $$('[data-jump-view]').forEach(button => button.addEventListener("click", () => showView(button.dataset.jumpView)));

  $("#mobileMenuButton").addEventListener("click", () => {
    const nav = $(".main-nav");
    const open = nav.classList.toggle("mobile-open");
    $("#mobileMenuButton").setAttribute("aria-expanded", String(open));
  });

  $("#accountButton").addEventListener("click", handleAccountButton);
  $("#accountForm").addEventListener("submit", submitAccount);
  $("#accountModeToggle").addEventListener("click", () => setAccountMode(state.accountMode === "signin" ? "signup" : "signin"));

  $("#animeSearchButton").addEventListener("click", () => {
    state.animeSearchText = cleanText($("#animeSearch").value, 80);
    loadAnime(true);
  });
  $("#animeSearch").addEventListener("keydown", event => {
    if (event.key === "Enter") {
      state.animeSearchText = cleanText(event.currentTarget.value, 80);
      loadAnime(true);
    }
  });
  $("#animeSort").addEventListener("change", event => { state.currentSort = event.target.value; loadAnime(true); });
  $("#genreChips").addEventListener("click", event => {
    const chip = event.target.closest("[data-genre]");
    if (!chip) return;
    state.currentGenre = chip.dataset.genre;
    $$("[data-genre]").forEach(item => item.classList.toggle("selected", item === chip));
    loadAnime(true);
  });
  $("#loadMoreAnime").addEventListener("click", () => {
    if (!state.animeLoading && state.animeHasNext) { state.animePage += 1; loadAnime(false); }
  });

  document.addEventListener("click", event => {
    const animeCard = event.target.closest("[data-open-anime]");
    if (animeCard) {
      openAnimeDetails(animeCard.dataset.openAnime);
      return;
    }
    const characterCard = event.target.closest("[data-open-character]");
    if (characterCard) {
      openCharacterDetails(characterCard.dataset.openCharacter);
      return;
    }
    const closeButton = event.target.closest("[data-close]");
    if (closeButton) {
      const type = closeButton.dataset.close;
      const modal = type === "anime" ? $("#animeModal") : type === "character" ? $("#characterModal") : $("#accountModal");
      closeModal(modal);
    }
  });

  $("#animeDetailContent").addEventListener("click", event => {
    if (event.target.closest("#watchlistToggle")) addToWatchlist(state.activeAnime);
  });

  $("#characterDetailContent").addEventListener("click", event => {
    if (event.target.closest("#discussCharacter")) {
      const name = state.activeCharacter?.name?.full || "this character";
      closeModal($("#characterModal"));
      showView("community");
      $("#postType").value = "discussion";
      $("#postCategory").value = "Character";
      $("#postTitle").value = `Let's discuss ${name}`;
      $("#postAnime").focus();
      $("#postBody").focus();
    }
  });

  $("#watchlistFilters").addEventListener("click", event => {
    const button = event.target.closest("[data-list-filter]");
    if (!button) return;
    state.watchlistFilter = button.dataset.listFilter;
    $$("[data-list-filter]").forEach(item => item.classList.toggle("selected", item === button));
    renderWatchlist();
  });

  $("#watchlistGrid").addEventListener("change", event => {
    const select = event.target.closest("[data-watchlist-status]");
    if (!select) return;
    const item = state.watchlist.find(anime => Number(anime.id) === Number(select.dataset.watchlistStatus));
    if (item) {
      item.status = select.value;
      writeJSON(STORAGE.list, state.watchlist);
      renderWatchlist();
      showToast("Watch status updated.");
    }
  });

  $("#postForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = $("#publishPostButton");
    const formData = new FormData();
    formData.set("post_type", $("#postType").value);
    formData.set("category", $("#postCategory").value);
    formData.set("title", $("#postTitle").value);
    formData.set("anime_title", $("#postAnime").value);
    formData.set("body", $("#postBody").value);
    submit.disabled = true;
    setStatus($("#postFormStatus"), "Publishing…");
    try {
      await createCommunityPost(formData);
      form.reset();
      if (!state.cloudEnabled) $("#localDisplayName").value = localUserName();
      setStatus($("#postFormStatus"), "Your post is published.", "success");
      showToast(state.cloudEnabled ? "Published to the community." : "Saved in this browser's demo feed.");
    } catch (error) {
      console.error("Post publishing error:", error);
      setStatus($("#postFormStatus"), error.message || "Could not publish post.", "error");
    } finally {
      submit.disabled = false;
    }
  });

  $("#communityFeed").addEventListener("click", async event => {
    const voteButton = event.target.closest("[data-vote]");
    if (voteButton) {
      voteButton.disabled = true;
      try { await castVote(voteButton.dataset.postId, voteButton.dataset.vote); }
      catch (error) { showToast(error.message || "Could not save your vote.", true); }
      finally { voteButton.disabled = false; }
      return;
    }
    const commentsButton = event.target.closest("[data-comments]");
    if (commentsButton) {
      const id = commentsButton.dataset.comments;
      const panel = $(`#comments-${CSS.escape(id)}`);
      const opened = panel.classList.toggle("open");
      if (opened) loadComments(id);
      return;
    }
  });

  $("#communityFeed").addEventListener("submit", async event => {
    const form = event.target.closest("[data-comment-form]");
    if (!form) return;
    event.preventDefault();
    const input = $("input[name='comment']", form);
    const submit = $("button[type='submit']", form);
    submit.disabled = true;
    try {
      await createComment(form.dataset.commentForm, input.value);
      input.value = "";
      showToast("Reply added.");
    } catch (error) {
      showToast(error.message || "Could not add reply.", true);
    } finally { submit.disabled = false; }
  });

  $$("[data-feed]").forEach(button => button.addEventListener("click", () => {
    state.feedMode = button.dataset.feed;
    $$("[data-feed]").forEach(item => item.classList.toggle("active", item === button));
    renderCommunityFeed();
  }));
  $("#feedSearch").addEventListener("input", renderCommunityFeed);
  $$("[data-topic]").forEach(button => button.addEventListener("click", () => {
    showView("community");
    const categoryMap = { Character: "Character", Theory: "Theory", Versus: "Versus", Recommendation: "Recommendation" };
    $("#postCategory").value = categoryMap[button.dataset.topic] || "General";
    $("#postTitle").focus();
  }));

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      $$(".modal:not(.hidden)").forEach(modal => closeModal(modal));
    }
    if (event.key === "Enter" && event.target.matches(".anime-card, .character-card, .recommendation-card")) {
      event.preventDefault();
      event.target.click();
    }
  });
}

function initialize() {
  if ($("#localDisplayName")) {
    $("#localDisplayName").value = localStorage.getItem(STORAGE.localName) || "AnimeFan";
    $("#localDisplayName").addEventListener("change", event => {
      localStorage.setItem(STORAGE.localName, cleanText(event.target.value, 24) || "AnimeFan");
    });
  }
  attachEvents();
  configureSupabase();
  updateAccountUI();
  renderWatchlist();
  loadAnime(true);
  if (!state.cloudEnabled) loadCommunity();
}

document.addEventListener("DOMContentLoaded", initialize);
