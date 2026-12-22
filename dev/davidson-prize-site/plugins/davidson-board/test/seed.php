<?php
/**
 * Put believable cards on the board so the pages can be looked at.
 *
 *   php test/seed.php <wordpress-dir> [--clear]
 *
 * Test data only. Every account it makes is marked, so --clear can find them
 * again and nothing it creates is mistaken for a real member.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php seed.php <wordpress-dir> [--clear]\n");
}

$_SERVER['HTTP_HOST'] = '127.0.0.1:8080';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";
require_once ABSPATH . 'wp-admin/includes/user.php';

$clear = in_array('--clear', $argv, true);

$existing = get_users(['meta_key' => 'davidson_seed', 'meta_value' => '1', 'fields' => 'ID']);
foreach ($existing as $id) {
    wp_delete_user((int) $id);
}
printf("removed %d seeded accounts\n", count($existing));

if ($clear) {
    exit(0);
}

$people = [
    ['Amara Osei', 'arch', 'Architect', 'London', '8-12 hrs/wk', 'Housing-led practice, mostly retrofit and infill. I have run two community consultations and would like to work on something at street scale.', ['housing', 'retrofit', 'consultation'], 'available'],
    ['Tom Beresford', 'film', 'Documentary director', 'Manchester', '4-8 hrs/wk', 'I make short documentaries about places and the people arguing over them. Happy to shoot and cut.', ['documentary', 'editing'], 'available'],
    ['Priya Raman', 'comms', 'Writer and strategist', 'Bristol', '2-4 hrs/wk', 'I write for architecture and design practices. Good at turning a complicated idea into something a jury will follow.', ['copywriting', 'narrative'], 'available'],
    ['Nils Andersen', 'climate', 'Building physicist', 'Remote', '4-8 hrs/wk', 'Whole-life carbon and fabric performance. I can model a scheme and tell you where it actually loses.', ['carbon', 'modelling'], 'available'],
    ['Jo Whitfield', 'land', 'Landscape architect', 'Glasgow', '8-12 hrs/wk', 'Public realm, play and planting. Interested in schemes where the outside space does the heavy lifting.', ['public realm', 'play'], 'team'],
    ['Deniz Kaya', 'people', 'Housing researcher', 'London', '12+ hrs/wk', 'I research how people actually use housing, through interviews and long observation rather than survey data.', ['research', 'housing'], 'available'],
    ['Marcus Hale', 'product', 'Furniture designer', 'Sheffield', '2-4 hrs/wk', 'Small-batch making and fit-out. I like problems where the brief is tight and the budget is tighter.', ['making', 'fit-out'], 'available'],
    ['Saoirse Bennett', 'arch', 'Part II architectural assistant', 'Dublin', '12+ hrs/wk', 'Recently qualified, keen to work on a competition entry and learn from people further along.', ['visualisation', 'drawing'], 'available'],
    ['Leon Mbeki', 'film', 'Editor and motion designer', 'London', '4-8 hrs/wk', 'Short-form edit and titles. I have cut three competition films and know what a two-minute limit does to a story.', ['editing', 'motion'], 'team'],
];

$made = 0;
foreach ($people as [$name, $group, $role, $region, $hours, $bio, $tags, $status]) {
    $slug = sanitize_title($name);
    $email = 'seed-' . $slug . '@example.com';

    $user_id = wp_insert_user([
        'user_login'   => 'seed_' . str_replace('-', '_', $slug),
        'user_email'   => $email,
        'user_pass'    => wp_generate_password(32),
        'display_name' => $name,
        'role'         => DAVIDSON_ROLE,
    ]);
    if (is_wp_error($user_id)) {
        printf("  skipped %s: %s\n", $name, $user_id->get_error_message());
        continue;
    }
    $user_id = (int) $user_id;

    $checked = davidson_card_fields([
        'name'             => $name,
        'discipline_group' => $group,
        'role'             => $role,
        'region'           => $region,
        'hours'            => $hours,
        'bio'              => $bio,
        'tags'             => $tags,
        'links'            => [['label' => 'Work', 'url' => 'https://example.com/' . $slug]],
    ]);
    if (!$checked['ok']) {
        printf("  INVALID %s: %s\n", $name, implode(', ', $checked['errors']));
        continue;
    }

    davidson_save_card($user_id, $checked['value']);
    update_user_meta($user_id, davidson_meta_key('cycle'), (string) davidson_current_cycle());
    update_user_meta($user_id, davidson_meta_key('status'), $status);
    update_user_meta($user_id, 'davidson_seed', '1');
    $made++;
}

printf("seeded %d cards for cycle %d\n", $made, davidson_current_cycle());
