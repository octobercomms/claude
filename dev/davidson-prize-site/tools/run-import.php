<?php
/**
 * A one-off way to run the importers when the control panel cannot.
 *
 * The host's scheduled-tasks feature refused both its test button and saving
 * a task, with errors of its own rather than anything from the scripts, which
 * left no way to run a PHP file on the server at all. This gives one: drop it
 * in the web root, open it with the token below, read the output in the
 * browser, then delete the file.
 *
 * The importers themselves stay command-line only. They run here because this
 * file defines DAVIDSON_IMPORT_RUNNER after checking the token, so a plain
 * request to either script still refuses.
 *
 * Delete this file once the import is done. It is guarded, but it is a file in
 * the web root that writes to the database, and it has no reason to outlive
 * the ten minutes it is needed for.
 */

const RUN_TOKEN = 'l1mkgOgNkYcl564paUQ7cDOj';

if (!hash_equals(RUN_TOKEN, (string) ($_GET['token'] ?? ''))) {
    http_response_code(403);
    exit("No.\n");
}

header('Content-Type: text/plain; charset=utf-8');

$jobs = [
    'home' => ['import-home.php', 'home.json'],
    'pages' => ['import-pages.php', 'pages.json'],
    'cards' => ['import-cards.php', 'story-cards.json'],
];

$job = (string) ($_GET['job'] ?? '');

if (!isset($jobs[$job])) {
    exit("Add &job=home, &job=pages or &job=cards to the address.\n");
}

// The importers sit in a folder beside the web root, where they are not
// served. Their paths are passed in rather than left to their own defaults,
// which look for public_html beside the script and would be wrong from here.
$folder = dirname(__DIR__) . '/davidson-import';
[$script, $data] = $jobs[$job];

$script = $folder . '/' . $script;
$data = $folder . '/' . $data;

foreach ([$script, $data] as $file) {
    if (!is_file($file)) {
        exit("Not found: {$file}\n");
    }
}

// Both read their arguments the way the command line would hand them over.
$argv = [$script, __DIR__, $data];
$argc = count($argv);
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = $argc;

set_time_limit(900);

define('DAVIDSON_IMPORT_RUNNER', true);

require $script;
