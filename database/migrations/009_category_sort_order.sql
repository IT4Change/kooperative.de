-- Migration 009: Kategorie-Reihenfolge aus dem Code in categories.sort_order
--
-- Bisher gab der neue Shop die Reihenfolge der Kategorien im Code vor
-- (CATEGORY_ORDER in app/server/utils/catalog.ts) und hob "Elixiere und Saefte"
-- per Code aus der ausgeblendeten Kategorie "Lebensmittel" auf die oberste
-- Ebene (nur noch fuer alte Dumps noetig, siehe unten). Ab jetzt sortieren beide Shops nach sort_order, dann Name, gepflegt im
-- Admin. Diese Migration uebernimmt die bisherige Code-Reihenfolge einmalig, damit
-- der neue Shop beim Umstieg genauso aussieht wie vorher.
--
-- Altshop: Sein Hauptmenue ist fest verdrahtet (includes/header.php) und liest
-- weder parent_id noch sort_order. sort_order wirkt dort nur in der Seitenbox
-- "Kategorien" und in der Google-Sitemap; deren Reihenfolge aendert sich
-- einmalig und entspricht danach der des neuen Shops (bewusst so entschieden).
--
-- Bewusst per categories_id (Stand der Produktiv-DB): die Slugs hingen an den
-- Namen. Abstaende von 10 lassen Platz zum Einschieben. Kategorien, die die
-- Liste nicht kannte, bekommen hoehere Werte und stehen weiter hinten.
--
-- Datenaenderung an osCommerce-Tabellen, kein Schema. Laeuft einmal (Tracking in
-- koop_schema_migrations), danach gehoeren die Werte dem Admin.

-- "Elixiere und Saefte" auf die oberste Ebene. In der Produktiv-DB steht sie dort
-- schon (umgehaengt am 2026-09-11, Dump vom 2026-12-25); die Zeile greift nur in
-- aelteren Dumps (Dev, Tests), in denen sie noch unter Lebensmittel (52) liegt.
UPDATE `categories` SET `parent_id` = 0 WHERE `categories_id` = 59 AND `parent_id` = 52;

-- Oberste Ebene: Buecher, Medien, Papeterie, Sonett, Koerperpflege,
-- Elixiere und Saefte, Holz, dahinter das im neuen Shop ausgeblendete Lebensmittel.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 21;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 23;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 24;
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 22;
UPDATE `categories` SET `sort_order` = 50 WHERE `categories_id` = 45;
UPDATE `categories` SET `sort_order` = 60 WHERE `categories_id` = 59;
UPDATE `categories` SET `sort_order` = 70 WHERE `categories_id` = 25;
UPDATE `categories` SET `sort_order` = 80 WHERE `categories_id` = 52;

-- Buecher: Verlag der Kooperative, Andere Buecher, Kataloge, (Karten), Noten.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 26;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 50;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 27;
UPDATE `categories` SET `sort_order` = 50 WHERE `categories_id` = 28;

-- Papeterie: Postkarten, Buecher, Notizblocks, Poster, (Planeten-)Karten.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 41;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 39;
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 38;
UPDATE `categories` SET `sort_order` = 50 WHERE `categories_id` = 40;

-- Karten (29) zieht gerade von Buecher in die Papeterie um: je nachdem, wo sie
-- beim Deploy liegt, an ihren Platz in der jeweiligen Liste (in der Papeterie
-- hinter Poster; dorthin legt sie auch das Umhaengen im Admin, das ans Ende
-- der neuen Geschwister sortiert).
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 29 AND `parent_id` = 21;
UPDATE `categories` SET `sort_order` = 60 WHERE `categories_id` = 29 AND `parent_id` = 24;

-- Medien: Film, Musik, Sprache, Text.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 37;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 35;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 36;
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 51;

-- Sonett: Waesche, Putzmittel, Geschirr, Zubehoer, Koerperpflege.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 33;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 32;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 30;
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 34;
UPDATE `categories` SET `sort_order` = 50 WHERE `categories_id` = 31;

-- Koerperpflege: Bad & Dusche, Haut & Haare, Hand & Fusz, Gesicht, Mund & Zaehne,
-- Anwendungen.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 62;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 61;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 63;
UPDATE `categories` SET `sort_order` = 40 WHERE `categories_id` = 46;
UPDATE `categories` SET `sort_order` = 50 WHERE `categories_id` = 64;
UPDATE `categories` SET `sort_order` = 60 WHERE `categories_id` = 60;

-- Holz: Spiele, Saerge, dahinter das nicht gelistete Tueren.
UPDATE `categories` SET `sort_order` = 10 WHERE `categories_id` = 43;
UPDATE `categories` SET `sort_order` = 20 WHERE `categories_id` = 42;
UPDATE `categories` SET `sort_order` = 30 WHERE `categories_id` = 44;
