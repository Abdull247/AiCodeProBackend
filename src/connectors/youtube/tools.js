// YouTube agent toolset. Every tool maps to one YouTube Data API v3 (or
// YouTube Analytics) request for the connected channel.
//
// TOOL_SPECS is the catalogue the agent (and the API) sees. HANDLERS runs a
// tool with the authenticated channel's API client.

const { truncate } = require("../validate");

const p = (type, required, description) => ({ type, required, description });
const P = (name, type, required, description) => ({ name, type, required, description });

const TOOL_SPECS = [
  // ---- Account and channel ------------------------------------------------
  {
    name: "get_account_info",
    category: "account",
    description: "Get the connected YouTube channel and account status (no API call).",
    parameters: []
  },
  {
    name: "get_channel",
    category: "channel",
    description: "Get the channel details, statistics and uploads playlist of the connected channel.",
    parameters: []
  },
  {
    name: "get_channel_analytics",
    category: "analytics",
    description: "Get channel analytics (views, watch time, subscribers gained/lost, likes, comments, shares) by day.",
    parameters: [
      P("start_date", "string", false, "Start date YYYY-MM-DD (default 28 days ago)"),
      P("end_date", "string", false, "End date YYYY-MM-DD (default today)"),
      P("metrics", "string", false, "Comma separated Analytics metrics; default views,estimatedMinutesWatched,subscribersGained,subscribersLost,likes,comments,shares"),
      P("dimensions", "string", false, 'Dimension, default "day"; send "none" for totals only')
    ]
  },
  {
    name: "get_video_analytics",
    category: "analytics",
    description: "Get analytics for one video (views, watch time, average view duration, likes, comments, shares).",
    parameters: [
      P("video_id", "string", true, "YouTube video id"),
      P("start_date", "string", false, "Start date YYYY-MM-DD (default 28 days ago)"),
      P("end_date", "string", false, "End date YYYY-MM-DD (default today)"),
      P("metrics", "string", false, "Comma separated Analytics metrics"),
      P("dimensions", "string", false, 'Dimension, default "day"')
    ]
  },

  // ---- Videos --------------------------------------------------------------
  {
    name: "list_videos",
    category: "videos",
    description: "List the videos uploaded to the connected channel, newest first, with statistics and privacy status.",
    parameters: [
      P("limit", "number", false, "How many videos (default 25, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "get_video",
    category: "videos",
    description: "Get full details, statistics and status of one video.",
    parameters: [P("video_id", "string", true, "YouTube video id")],
  },
  {
    name: "search_videos",
    category: "videos",
    description: "Search your own channel's videos by text using YouTube search.",
    parameters: [
      P("query", "string", true, "Words to search for in your videos"),
      P("limit", "number", false, "How many results (default 10, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "upload_video",
    category: "videos",
    description: "Upload a video from a public URL or a data URL. The video starts private unless you set privacy.",
    parameters: [
      P("title", "string", true, "Video title (max 100 characters)"),
      P("url", "string", true, "Public video URL or data URL (data:video/mp4;base64,...)"),
      P("description", "string", false, "Video description"),
      P("tags", "array", false, "Tags"),
      P("category_id", "string", false, "YouTube category id (default 22 = People & Blogs)"),
      P("privacy", "string", false, '"private" (default), "unlisted" or "public"'),
      P("made_for_kids", "boolean", false, "Mark the video as made for kids"),
      P("thumbnail_url", "string", false, "Optional thumbnail image URL or data URL"),
      P("mime_type", "string", false, "Video MIME type when it cannot be detected (default video/mp4)")
    ]
  },
  {
    name: "update_video",
    category: "videos",
    description: "Update a video's title, description, tags, category or privacy status. Only the given fields change.",
    parameters: [
      P("video_id", "string", true, "YouTube video id"),
      P("title", "string", false, "New title"),
      P("description", "string", false, "New description"),
      P("tags", "array", false, "New tags (replaces the old tags)"),
      P("category_id", "string", false, "New category id"),
      P("privacy", "string", false, '"private", "unlisted" or "public"'),
      P("made_for_kids", "boolean", false, "Made for kids flag")
    ]
  },
  {
    name: "delete_video",
    category: "videos",
    description: "Delete a video from the connected channel. This cannot be undone.",
    parameters: [P("video_id", "string", true, "YouTube video id")],
  },
  {
    name: "set_thumbnail",
    category: "videos",
    description: "Set the thumbnail image of a video from a public URL or a data URL (max 2 MB).",
    parameters: [
      P("video_id", "string", true, "YouTube video id"),
      P("url", "string", true, "Public image URL or data URL")
    ]
  },

  // ---- Playlists -----------------------------------------------------------
  {
    name: "list_playlists",
    category: "playlists",
    description: "List the playlists of the connected channel.",
    parameters: [
      P("limit", "number", false, "How many playlists (default 25, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "create_playlist",
    category: "playlists",
    description: "Create a new playlist on the connected channel.",
    parameters: [
      P("title", "string", true, "Playlist title"),
      P("description", "string", false, "Playlist description"),
      P("privacy", "string", false, '"private" (default), "unlisted" or "public"')
    ]
  },
  {
    name: "update_playlist",
    category: "playlists",
    description: "Update a playlist's title, description or privacy.",
    parameters: [
      P("playlist_id", "string", true, "Playlist id"),
      P("title", "string", false, "New title"),
      P("description", "string", false, "New description"),
      P("privacy", "string", false, '"private", "unlisted" or "public"')
    ]
  },
  {
    name: "delete_playlist",
    category: "playlists",
    description: "Delete a playlist. This cannot be undone.",
    parameters: [P("playlist_id", "string", true, "Playlist id")],
  },
  {
    name: "list_playlist_items",
    category: "playlists",
    description: "List the videos in a playlist.",
    parameters: [
      P("playlist_id", "string", true, "Playlist id"),
      P("limit", "number", false, "How many items (default 25, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "add_playlist_item",
    category: "playlists",
    description: "Add a video to a playlist.",
    parameters: [
      P("playlist_id", "string", true, "Playlist id"),
      P("video_id", "string", true, "YouTube video id"),
      P("position", "number", false, "0-based position in the playlist")
    ]
  },
  {
    name: "remove_playlist_item",
    category: "playlists",
    description: "Remove a video from a playlist. Give playlist_item_id, or playlist_id and video_id.",
    parameters: [
      P("playlist_item_id", "string", false, "Playlist item id (from list_playlist_items)"),
      P("playlist_id", "string", false, "Playlist id (used with video_id)"),
      P("video_id", "string", false, "Video id (used with playlist_id)")
    ]
  },

  // ---- Comments ------------------------------------------------------------
  {
    name: "list_comments",
    category: "comments",
    description: "List comments on a video, or recent comments on the whole channel when video_id is omitted.",
    parameters: [
      P("video_id", "string", false, "Video id; omit to read comments across the channel"),
      P("limit", "number", false, "How many threads (default 20, max 100)"),
      P("order", "string", false, '"time" (default) or "relevance"'),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  },
  {
    name: "reply_to_comment",
    category: "comments",
    description: "Post a reply to a comment thread on the channel.",
    parameters: [
      P("comment_id", "string", true, "Top-level comment id (from list_comments)"),
      P("text", "string", true, "Reply text")
    ]
  },
  {
    name: "moderate_comment",
    category: "comments",
    description: "Set a comment's moderation status: published, heldForReview or likelySpam.",
    parameters: [
      P("comment_id", "string", true, "Comment id"),
      P("status", "string", true, '"published", "heldForReview" or "likelySpam"')
    ]
  },
  {
    name: "delete_comment",
    category: "comments",
    description: "Delete a comment or reply from the channel's videos. This cannot be undone.",
    parameters: [P("comment_id", "string", true, "Comment id")],
  },

  // ---- Live broadcasts -----------------------------------------------------
  {
    name: "list_live_broadcasts",
    category: "live",
    description: "List the channel's live broadcasts with their status and scheduled times.",
    parameters: [
      P("limit", "number", false, "How many broadcasts (default 25, max 50)"),
      P("page_token", "string", false, "Page token from a previous call")
    ]
  }
];

const TOOL_NAMES = new Set(TOOL_SPECS.map((t) => t.name));

function str(v) {
  return v === undefined || v === null ? "" : String(v);
}

function need(args, key) {
  const value = args[key];
  if (value === undefined || value === null || value === "") throw new Error(`${key} is required`);
  return value;
}

function listOf(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) {
    return value
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function boolOf(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}

function privacyOf(value, fallback = "private") {
  const raw = str(value).trim().toLowerCase();
  if (!raw) return fallback;
  if (!["private", "unlisted", "public"].includes(raw)) {
    throw new Error('privacy must be "private", "unlisted" or "public"');
  }
  return raw;
}

function clampLimit(value, fallback = 25, max = 50) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function dateArg(value, fallback) {
  const text = str(value).trim();
  if (!text) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error("Dates must use YYYY-MM-DD.");
  return text;
}

const MIME_BY_EXT = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif"
};

function guessMime(url, fallback) {
  const clean = String(url).split("?")[0].split("#")[0].toLowerCase();
  const dot = clean.lastIndexOf(".");
  if (dot >= 0) {
    const mime = MIME_BY_EXT[clean.slice(dot)];
    if (mime) return mime;
  }
  return fallback;
}

async function readMedia(args, { maxBytes, label, fallbackMime }) {
  const url = str(args.url || args.thumbnail_url).trim();
  if (!url) throw new Error("url is required (a public http(s) URL or a data URL).");
  if (url.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!match) throw new Error("The data URL is not valid.");
    const buffer = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));
    if (buffer.length === 0) throw new Error(`The ${label} is empty.`);
    if (buffer.length > maxBytes) {
      throw new Error(`The ${label} is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB).`);
    }
    return { buffer, mimeType: match[1] || fallbackMime };
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("url must start with http://, https:// or data:");
  }
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: "*/*", "User-Agent": "VymeAgent/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(120000)
    });
  } catch (err) {
    throw new Error(`Could not download the ${label}: ${err.message}`);
  }
  if (!res.ok) throw new Error(`Could not download the ${label} (HTTP ${res.status}).`);
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    throw new Error(`The ${label} is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB).`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error(`The ${label} is empty.`);
  if (buffer.length > maxBytes) {
    throw new Error(`The ${label} is too large (max ${Math.floor(maxBytes / (1024 * 1024))} MB).`);
  }
  const contentType = (res.headers.get("content-type") || "").split(";")[0].trim();
  const mimeType = contentType && contentType !== "application/octet-stream" ? contentType : guessMime(url, fallbackMime);
  return { buffer, mimeType };
}

function videoSummary(item) {
  if (!item) return null;
  const snippet = item.snippet || {};
  return {
    id: item.id,
    title: snippet.title || null,
    description: snippet.description ? truncate(snippet.description, 1000) : "",
    publishedAt: snippet.publishedAt || null,
    channelId: snippet.channelId || null,
    channelTitle: snippet.channelTitle || null,
    tags: snippet.tags || [],
    categoryId: snippet.categoryId || null,
    thumbnails: snippet.thumbnails || {},
    privacyStatus: item.status?.privacyStatus || null,
    uploadStatus: item.status?.uploadStatus || null,
    duration: item.contentDetails?.duration || null,
    statistics: item.statistics || {},
    url: item.id ? `https://www.youtube.com/watch?v=${item.id}` : null
  };
}

function channelSummary(item) {
  const snippet = item.snippet || {};
  const stats = item.statistics || {};
  return {
    id: item.id,
    title: snippet.title || null,
    description: snippet.description || "",
    customUrl: snippet.customUrl || null,
    country: snippet.country || null,
    publishedAt: snippet.publishedAt || null,
    thumbnails: snippet.thumbnails || {},
    statistics: {
      viewCount: stats.viewCount || "0",
      subscriberCount: stats.subscriberCount || "0",
      hiddenSubscriberCount: Boolean(stats.hiddenSubscriberCount),
      videoCount: stats.videoCount || "0"
    },
    uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads || null
  };
}

function analyticsReport(report, extra) {
  const headers = Array.isArray(report?.columnHeaders) ? report.columnHeaders : [];
  const names = headers.map((header) => header.name);
  const rows = (Array.isArray(report?.rows) ? report.rows : []).map((row) => {
    const out = {};
    names.forEach((name, index) => {
      out[name] = row[index];
    });
    return out;
  });
  return { ...extra, columns: names, rowCount: rows.length, rows };
}

function buildMultipart(metadata, media, mimeType) {
  const boundary = `vyme${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    "utf8"
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    body: Buffer.concat([head, media, tail]),
    contentType: `multipart/related; boundary=${boundary}`
  };
}

function videoMetadata(args, existing) {
  const snippet = {};
  const old = existing?.snippet || {};
  if (old.title !== undefined) snippet.title = old.title;
  if (old.description !== undefined) snippet.description = old.description;
  if (old.tags !== undefined) snippet.tags = old.tags;
  if (old.categoryId !== undefined) snippet.categoryId = old.categoryId;
  if (args.title !== undefined) snippet.title = str(args.title).trim();
  if (args.description !== undefined) snippet.description = str(args.description);
  if (args.tags !== undefined) snippet.tags = listOf(args.tags);
  if (args.category_id !== undefined || args.categoryId !== undefined) {
    snippet.categoryId = str(args.category_id ?? args.categoryId).trim();
  }
  if (!existing) {
    if (!snippet.title) throw new Error("title is required");
    if (snippet.title.length > 100) throw new Error("title must be at most 100 characters.");
    if (!snippet.description) snippet.description = "";
    if (!snippet.tags) snippet.tags = [];
    if (!snippet.categoryId) snippet.categoryId = "22";
  }
  const status = {};
  if (existing?.status?.privacyStatus) status.privacyStatus = existing.status.privacyStatus;
  if (existing?.status?.selfDeclaredMadeForKids !== undefined) {
    status.selfDeclaredMadeForKids = existing.status.selfDeclaredMadeForKids;
  }
  if (args.privacy !== undefined || args.privacy_status !== undefined || args.privacyStatus !== undefined) {
    status.privacyStatus = privacyOf(args.privacy ?? args.privacy_status ?? args.privacyStatus, "private");
  } else if (!existing) {
    status.privacyStatus = "private";
  }
  if (args.made_for_kids !== undefined || args.madeForKids !== undefined) {
    status.selfDeclaredMadeForKids = boolOf(args.made_for_kids ?? args.madeForKids);
  }
  return { snippet, status };
}

async function setThumbnailFor(api, videoId, url) {
  const image = await readMedia({ url }, { maxBytes: 2 * 1024 * 1024, label: "thumbnail", fallbackMime: "image/jpeg" });
  await api.setThumbnail({ videoId, uploadType: "media" }, image.buffer, image.mimeType);
  return { videoId, mimeType: image.mimeType, bytes: image.buffer.length };
}

function commentSummary(comment) {
  const snippet = comment?.snippet || {};
  return {
    id: comment?.id || null,
    author: snippet.authorDisplayName || null,
    authorChannelId: snippet.authorChannelId?.value || null,
    text: truncate(snippet.textDisplay || snippet.textOriginal || "", 2000),
    likeCount: Number(snippet.likeCount || 0),
    publishedAt: snippet.publishedAt || null,
    updatedAt: snippet.updatedAt || null
  };
}

function buildHandlers(api, account, config) {
  const MAX_UPLOAD_BYTES = Number(process.env.YOUTUBE_MAX_UPLOAD_BYTES) || 128 * 1024 * 1024;

  return {
    // ---- account and channel ----------------------------------------------
    get_account_info: async () => ({
      accountId: account.id,
      channelId: account.channelId || account.providerAccountId,
      title: account.title || account.displayName || null,
      handle: account.handle || null,
      email: account.email || null,
      avatarUrl: account.avatarUrl || null,
      status: account.status,
      isDefault: Boolean(account.isDefault),
      connectedAt: account.connectedAt || account.createdAt || null,
      url: account.channelId ? `https://www.youtube.com/channel/${account.channelId}` : null
    }),
    get_channel: async () => {
      const res = await api.get("/channels", {
        part: "snippet,contentDetails,statistics,brandingSettings",
        mine: "true"
      });
      const item = res?.items?.[0];
      if (!item) throw new Error("No YouTube channel is connected to this Google account.");
      return { channel: channelSummary(item) };
    },
    get_channel_analytics: async (args) => {
      if (config.youtube && config.youtube.analyticsEnabled === false) {
        throw new Error("YouTube Analytics is turned off on the connector server.");
      }
      const end = dateArg(args.end_date, isoDate(new Date()));
      const start = dateArg(args.start_date, isoDate(new Date(Date.now() - 27 * 24 * 3600 * 1000)));
      const metrics =
        str(args.metrics) || "views,estimatedMinutesWatched,subscribersGained,subscribersLost,likes,comments,shares";
      const rawDimensions = str(args.dimensions).trim() || "day";
      const dimensions = rawDimensions.toLowerCase() === "none" ? "" : rawDimensions;
      const report = await api.analytics({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics,
        dimensions: dimensions || undefined,
        sort: dimensions === "day" ? "day" : undefined
      });
      return analyticsReport(report, { startDate: start, endDate: end, metrics, dimensions: dimensions || "totals" });
    },
    get_video_analytics: async (args) => {
      if (config.youtube && config.youtube.analyticsEnabled === false) {
        throw new Error("YouTube Analytics is turned off on the connector server.");
      }
      const videoId = str(need(args, "video_id")).trim();
      const end = dateArg(args.end_date, isoDate(new Date()));
      const start = dateArg(args.start_date, isoDate(new Date(Date.now() - 27 * 24 * 3600 * 1000)));
      const metrics =
        str(args.metrics) ||
        "views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained,subscribersLost";
      const rawDimensions = str(args.dimensions).trim() || "day";
      const dimensions = rawDimensions.toLowerCase() === "none" ? "" : rawDimensions;
      const report = await api.analytics({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics,
        dimensions: dimensions || undefined,
        filters: `video==${videoId}`,
        sort: dimensions === "day" ? "day" : undefined
      });
      return analyticsReport(report, {
        videoId,
        startDate: start,
        endDate: end,
        metrics,
        dimensions: dimensions || "totals"
      });
    },

    // ---- videos ------------------------------------------------------------
    list_videos: async (args) => {
      const limit = clampLimit(args.limit, 25, 50);
      const channel = await api.get("/channels", { part: "contentDetails", mine: "true" });
      const uploads = channel?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploads) throw new Error("Could not find the uploads playlist of this channel.");
      const playlistItems = await api.get("/playlistItems", {
        part: "snippet,contentDetails,status",
        playlistId: uploads,
        maxResults: limit,
        pageToken: str(args.page_token) || undefined
      });
      const ids = (playlistItems?.items || [])
        .map((item) => item.contentDetails?.videoId || item.snippet?.resourceId?.videoId)
        .filter(Boolean);
      let items = [];
      if (ids.length > 0) {
        const videos = await api.get("/videos", {
          part: "snippet,contentDetails,statistics,status",
          id: ids.join(","),
          maxResults: 50
        });
        const byId = new Map((videos?.items || []).map((item) => [item.id, item]));
        items = ids.map((id) => byId.get(id)).filter(Boolean);
      }
      return {
        channelId: account.channelId || null,
        uploadsPlaylistId: uploads,
        totalResults: playlistItems?.pageInfo?.totalResults ?? items.length,
        nextPageToken: playlistItems?.nextPageToken || null,
        videos: items.map(videoSummary)
      };
    },
    get_video: async (args) => {
      const videoId = str(need(args, "video_id")).trim();
      const res = await api.get("/videos", {
        part: "snippet,contentDetails,statistics,status",
        id: videoId
      });
      const item = res?.items?.[0];
      if (!item) throw new Error(`Video ${videoId} was not found.`);
      return { video: videoSummary(item) };
    },
    search_videos: async (args) => {
      const query = str(need(args, "query")).trim();
      const res = await api.get("/search", {
        part: "snippet",
        forMine: "true",
        type: "video",
        q: query,
        maxResults: clampLimit(args.limit, 10, 50),
        pageToken: str(args.page_token) || undefined
      });
      return {
        query,
        totalResults: res?.pageInfo?.totalResults ?? 0,
        nextPageToken: res?.nextPageToken || null,
        results: (res?.items || []).map((item) => ({
          videoId: item.id?.videoId || null,
          title: item.snippet?.title || null,
          description: truncate(item.snippet?.description || "", 500),
          publishedAt: item.snippet?.publishedAt || null,
          channelTitle: item.snippet?.channelTitle || null,
          thumbnails: item.snippet?.thumbnails || {},
          url: item.id?.videoId ? `https://www.youtube.com/watch?v=${item.id.videoId}` : null
        }))
      };
    },
    upload_video: async (args) => {
      const metadata = videoMetadata(args, null);
      if (!args.mime_type) {
        const guessed = guessMime(str(args.url), "");
        if (guessed) args = { ...args, mime_type: guessed };
      }
      const media = await readMedia(args, {
        maxBytes: MAX_UPLOAD_BYTES,
        label: "video",
        fallbackMime: str(args.mime_type) || "video/mp4"
      });
      const mimeType = str(args.mime_type) || media.mimeType || "video/mp4";
      const multipart = buildMultipart(metadata, media.buffer, mimeType);
      const uploaded = await api.uploadVideo(
        { uploadType: "multipart", part: "snippet,status" },
        multipart.body,
        multipart.contentType
      );
      const videoId = uploaded?.id || null;
      if (!videoId) throw new Error("YouTube did not return the new video id.");
      let thumb = null;
      if (args.thumbnail_url) {
        try {
          thumb = await setThumbnailFor(api, videoId, args.thumbnail_url);
          thumb = "set";
        } catch (err) {
          thumb = `failed: ${err.message}`;
        }
      }
      return {
        uploaded: true,
        videoId,
        title: uploaded?.snippet?.title || metadata.snippet.title,
        privacyStatus: uploaded?.status?.privacyStatus || metadata.status.privacyStatus,
        uploadStatus: uploaded?.status?.uploadStatus || null,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        bytes: media.buffer.length,
        thumbnail: thumb
      };
    },
    update_video: async (args) => {
      const videoId = str(need(args, "video_id")).trim();
      const current = await api.get("/videos", { part: "snippet,status", id: videoId });
      const item = current?.items?.[0];
      if (!item) throw new Error(`Video ${videoId} was not found.`);
      const { snippet, status } = videoMetadata(args, item);
      if (snippet.title && snippet.title.length > 100) throw new Error("title must be at most 100 characters.");
      if (snippet.title === "") throw new Error("title cannot be empty.");
      const res = await api.put("/videos", { part: "snippet,status" }, { id: videoId, snippet, status });
      const updated = res?.items?.[0] || { id: videoId, snippet, status };
      return { updated: true, video: videoSummary(updated) };
    },
    delete_video: async (args) => {
      const videoId = str(need(args, "video_id")).trim();
      await api.del("/videos", { id: videoId });
      return { deleted: true, videoId };
    },
    set_thumbnail: async (args) => {
      const videoId = str(need(args, "video_id")).trim();
      const result = await setThumbnailFor(api, videoId, need(args, "url"));
      return { set: true, ...result };
    },

    // ---- playlists ---------------------------------------------------------
    list_playlists: async (args) => {
      const res = await api.get("/playlists", {
        part: "snippet,contentDetails,status",
        mine: "true",
        maxResults: clampLimit(args.limit, 25, 50),
        pageToken: str(args.page_token) || undefined
      });
      return {
        totalResults: res?.pageInfo?.totalResults ?? 0,
        nextPageToken: res?.nextPageToken || null,
        playlists: (res?.items || []).map((item) => ({
          id: item.id,
          title: item.snippet?.title || null,
          description: item.snippet?.description || "",
          publishedAt: item.snippet?.publishedAt || null,
          privacyStatus: item.status?.privacyStatus || null,
          itemCount: item.contentDetails?.itemCount ?? null,
          thumbnails: item.snippet?.thumbnails || {},
          url: item.id ? `https://www.youtube.com/playlist?list=${item.id}` : null
        }))
      };
    },
    create_playlist: async (args) => {
      const title = str(need(args, "title")).trim();
      if (!title) throw new Error("title is required");
      const privacyStatus = privacyOf(args.privacy, "private");
      const res = await api.post(
        "/playlists",
        { part: "snippet,status" },
        { snippet: { title, description: str(args.description) }, status: { privacyStatus } }
      );
      const id = res?.id || null;
      return {
        created: true,
        playlistId: id,
        title: res?.snippet?.title || title,
        privacyStatus: res?.status?.privacyStatus || privacyStatus,
        url: id ? `https://www.youtube.com/playlist?list=${id}` : null
      };
    },
    update_playlist: async (args) => {
      const playlistId = str(need(args, "playlist_id")).trim();
      const current = await api.get("/playlists", { part: "snippet,status", id: playlistId });
      const item = current?.items?.[0];
      if (!item) throw new Error(`Playlist ${playlistId} was not found.`);
      const snippet = {};
      if (item.snippet?.title !== undefined) snippet.title = item.snippet.title;
      if (item.snippet?.description !== undefined) snippet.description = item.snippet.description;
      if (args.title !== undefined) snippet.title = str(args.title).trim();
      if (args.description !== undefined) snippet.description = str(args.description);
      if (!snippet.title) throw new Error("title cannot be empty.");
      const status = {};
      if (item.status?.privacyStatus) status.privacyStatus = item.status.privacyStatus;
      if (args.privacy !== undefined) status.privacyStatus = privacyOf(args.privacy, "private");
      await api.put("/playlists", { part: "snippet,status" }, { id: playlistId, snippet, status });
      return {
        updated: true,
        playlistId,
        title: snippet.title,
        description: snippet.description || "",
        privacyStatus: status.privacyStatus || null
      };
    },
    delete_playlist: async (args) => {
      const playlistId = str(need(args, "playlist_id")).trim();
      await api.del("/playlists", { id: playlistId });
      return { deleted: true, playlistId };
    },
    list_playlist_items: async (args) => {
      const playlistId = str(need(args, "playlist_id")).trim();
      const res = await api.get("/playlistItems", {
        part: "snippet,contentDetails,status",
        playlistId,
        maxResults: clampLimit(args.limit, 25, 50),
        pageToken: str(args.page_token) || undefined
      });
      return {
        playlistId,
        totalResults: res?.pageInfo?.totalResults ?? 0,
        nextPageToken: res?.nextPageToken || null,
        items: (res?.items || []).map((item) => ({
          playlistItemId: item.id,
          videoId: item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || null,
          title: item.snippet?.title || null,
          description: truncate(item.snippet?.description || "", 500),
          position: item.snippet?.position ?? null,
          publishedAt: item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt || null,
          privacyStatus: item.status?.privacyStatus || null,
          url: item.contentDetails?.videoId ? `https://www.youtube.com/watch?v=${item.contentDetails.videoId}` : null
        }))
      };
    },
    add_playlist_item: async (args) => {
      const playlistId = str(need(args, "playlist_id")).trim();
      const videoId = str(need(args, "video_id")).trim();
      const snippet = {
        playlistId,
        resourceId: { kind: "youtube#video", videoId }
      };
      if (args.position !== undefined && args.position !== null && args.position !== "") {
        const position = Number(args.position);
        if (!Number.isFinite(position) || position < 0) throw new Error("position must be a non-negative number.");
        snippet.position = Math.floor(position);
      }
      const res = await api.post("/playlistItems", { part: "snippet" }, { snippet });
      return { added: true, playlistItemId: res?.id || null, playlistId, videoId };
    },
    remove_playlist_item: async (args) => {
      let itemId = str(args.playlist_item_id).trim();
      const playlistId = str(args.playlist_id).trim();
      const videoId = str(args.video_id).trim();
      if (!itemId) {
        if (!playlistId || !videoId) {
          throw new Error("Give playlist_item_id, or playlist_id and video_id.");
        }
        const res = await api.get("/playlistItems", { part: "contentDetails", playlistId, maxResults: 50 });
        const found = (res?.items || []).find((item) => item.contentDetails?.videoId === videoId);
        if (!found) {
          throw new Error("Video is not in the first 50 items of that playlist. Use list_playlist_items and pass playlist_item_id.");
        }
        itemId = found.id;
      }
      await api.del("/playlistItems", { id: itemId });
      return { removed: true, playlistItemId: itemId };
    },

    // ---- comments ----------------------------------------------------------
    list_comments: async (args) => {
      const videoId = str(args.video_id).trim();
      const params = {
        part: "snippet,replies",
        maxResults: clampLimit(args.limit, 20, 100),
        order: str(args.order) === "relevance" ? "relevance" : "time",
        pageToken: str(args.page_token) || undefined
      };
      if (videoId) {
        params.videoId = videoId;
      } else {
        const channelId = account.channelId || account.providerAccountId;
        if (!channelId) throw new Error("This account has no channel id. Reconnect YouTube from Connectors.");
        params.allThreadsRelatedToChannelId = channelId;
      }
      const res = await api.get("/commentThreads", params);
      return {
        scope: videoId ? "video" : "channel",
        videoId: videoId || null,
        nextPageToken: res?.nextPageToken || null,
        totalResults: res?.pageInfo?.totalResults ?? 0,
        threads: (res?.items || []).map((thread) => ({
          threadId: thread.id,
          videoId: thread.snippet?.videoId || null,
          topLevelComment: commentSummary(thread.snippet?.topLevelComment),
          totalReplyCount: thread.snippet?.totalReplyCount ?? 0,
          replies: (thread.replies?.comments || []).map(commentSummary)
        }))
      };
    },
    reply_to_comment: async (args) => {
      const parentId = str(need(args, "comment_id")).trim();
      const text = str(need(args, "text")).trim();
      const res = await api.post(
        "/comments",
        { part: "snippet" },
        { snippet: { parentId, textOriginal: text } }
      );
      return { replied: true, commentId: res?.id || null, parentId, text: res?.snippet?.textOriginal || text };
    },
    moderate_comment: async (args) => {
      const commentId = str(need(args, "comment_id")).trim();
      const raw = str(need(args, "status")).trim();
      const allowed = { published: "published", heldForReview: "heldForReview", held_for_review: "heldForReview", likelySpam: "likelySpam", spam: "likelySpam" };
      const moderationStatus = allowed[raw];
      if (!moderationStatus) throw new Error('status must be "published", "heldForReview" or "likelySpam".');
      await api.post("/comments/setModerationStatus", { id: commentId, moderationStatus, banAuthor: "false" });
      return { moderated: true, commentId, moderationStatus };
    },
    delete_comment: async (args) => {
      const commentId = str(need(args, "comment_id")).trim();
      await api.del("/comments", { id: commentId });
      return { deleted: true, commentId };
    },

    // ---- live broadcasts ---------------------------------------------------
    list_live_broadcasts: async (args) => {
      const res = await api.get("/liveBroadcasts", {
        part: "snippet,status,contentDetails",
        mine: "true",
        maxResults: clampLimit(args.limit, 25, 50),
        pageToken: str(args.page_token) || undefined
      });
      return {
        totalResults: res?.pageInfo?.totalResults ?? 0,
        nextPageToken: res?.nextPageToken || null,
        broadcasts: (res?.items || []).map((item) => ({
          id: item.id,
          title: item.snippet?.title || null,
          description: truncate(item.snippet?.description || "", 500),
          scheduledStartTime: item.snippet?.scheduledStartTime || null,
          actualStartTime: item.snippet?.actualStartTime || null,
          actualEndTime: item.snippet?.actualEndTime || null,
          privacyStatus: item.status?.privacyStatus || null,
          lifeCycleStatus: item.status?.lifeCycleStatus || null,
          url: item.id ? `https://www.youtube.com/watch?v=${item.id}` : null
        }))
      };
    }
  };
}

async function runTool(context, name, args) {
  if (!TOOL_NAMES.has(name)) {
    const err = new Error(`Unknown YouTube tool '${name}'.`);
    err.statusCode = 404;
    err.code = "TOOL_NOT_FOUND";
    throw err;
  }
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const handlers = buildHandlers(context.api, context.account, context.config);
  const result = await handlers[name](input);
  return { tool: name, result };
}

function listTools() {
  return TOOL_SPECS;
}

module.exports = { TOOL_SPECS, TOOL_NAMES, runTool, listTools };
