-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_PlayHistory" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guildId" TEXT NOT NULL,
    "playedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedBy" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "length" REAL NOT NULL,
    "offset" REAL NOT NULL,
    "isLive" BOOLEAN NOT NULL,
    "thumbnailUrl" TEXT,
    "source" INTEGER NOT NULL
);
INSERT INTO "new_PlayHistory" ("artist", "guildId", "id", "isLive", "length", "offset", "playedAt", "requestedBy", "source", "thumbnailUrl", "title", "url") SELECT "artist", "guildId", "id", "isLive", "length", "offset", "playedAt", "requestedBy", "source", "thumbnailUrl", "title", "url" FROM "PlayHistory";
DROP TABLE "PlayHistory";
ALTER TABLE "new_PlayHistory" RENAME TO "PlayHistory";
CREATE INDEX "PlayHistory_guildId_playedAt_idx" ON "PlayHistory"("guildId", "playedAt");
CREATE TABLE "new_PlaylistTrack" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "playlistId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "length" REAL NOT NULL,
    "offset" REAL NOT NULL,
    "isLive" BOOLEAN NOT NULL,
    "thumbnailUrl" TEXT,
    "source" INTEGER NOT NULL,
    "playlistTitle" TEXT,
    "playlistSource" TEXT,
    CONSTRAINT "PlaylistTrack_playlistId_fkey" FOREIGN KEY ("playlistId") REFERENCES "Playlist" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_PlaylistTrack" ("artist", "id", "isLive", "length", "offset", "playlistId", "playlistSource", "playlistTitle", "position", "source", "thumbnailUrl", "title", "url") SELECT "artist", "id", "isLive", "length", "offset", "playlistId", "playlistSource", "playlistTitle", "position", "source", "thumbnailUrl", "title", "url" FROM "PlaylistTrack";
DROP TABLE "PlaylistTrack";
ALTER TABLE "new_PlaylistTrack" RENAME TO "PlaylistTrack";
CREATE INDEX "PlaylistTrack_playlistId_idx" ON "PlaylistTrack"("playlistId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
