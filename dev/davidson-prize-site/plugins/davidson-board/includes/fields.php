<?php
/**
 * What a valid card is.
 *
 * A port of the Cloudflare board's lib/validate.js, rule for rule, so the two
 * versions agree about what they will accept while both exist. The front end
 * validates too; this is where the rule lives.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_GROUPS = [
    'arch'    => 'Architecture (ARB/RIAI)',
    'film'    => 'Film & motion',
    'comms'   => 'Communication craft',
    'climate' => 'Climate & engineering',
    'land'    => 'Landscape & urban',
    'people'  => 'Health, people & lived experience',
    'product' => 'Product, housing & delivery',
];

const DAVIDSON_HOURS = ['2-4 hrs/wk', '4-8 hrs/wk', '8-12 hrs/wk', '12+ hrs/wk'];

const DAVIDSON_LIMITS = [
    'name'      => 80,
    'role'      => 80,
    'region'    => 60,
    'bio'       => 600,
    'tag'       => 28,
    'tags'      => 6,
    'links'     => 3,
    'linkLabel' => 40,
    'linkUrl'   => 300,
    'message'   => 1200,
    'teamName'  => 80,
    'angle'     => 300,
    'members'   => 12,
];

/**
 * A single-line field: control characters out, whitespace collapsed, cut to
 * length. Not sanitize_text_field, which leaves the runs of whitespace that
 * let someone push a card's layout around.
 */
function davidson_clean($value, int $max): string
{
    if (!is_string($value)) {
        return '';
    }
    $value = preg_replace('/[\x00-\x1f\x7f]/u', ' ', $value) ?? '';
    $value = preg_replace('/\s+/u', ' ', $value) ?? '';
    return mb_substr(trim($value), 0, $max);
}

/** A multi-line field keeps its paragraph breaks and loses everything else. */
function davidson_clean_multiline($value, int $max): string
{
    if (!is_string($value)) {
        return '';
    }
    $value = preg_replace('/\r\n?/u', "\n", $value) ?? '';
    $value = preg_replace('/[\x00-\x09\x0b-\x1f\x7f]/u', ' ', $value) ?? '';
    $value = preg_replace('/[ \t]+/u', ' ', $value) ?? '';
    $value = preg_replace('/\n{3,}/u', "\n\n", $value) ?? '';
    return mb_substr(trim($value), 0, $max);
}

/**
 * Deliberately permissive. The only email test that means anything is whether
 * the sign-in link arrives, so this rejects obvious rubbish and nothing else.
 * Returns the normalised address, or an empty string.
 */
function davidson_email_key($value): string
{
    $value = strtolower(davidson_clean($value, 254));
    $pattern = '/^[^\s@,;:<>()\[\]\\\\"]+@[^\s@.,;:<>()\[\]\\\\"]+(\.[^\s@.,;:<>()\[\]\\\\"]+)+$/';
    return preg_match($pattern, $value) ? $value : '';
}

function davidson_is_group($value): bool
{
    return is_string($value) && array_key_exists($value, DAVIDSON_GROUPS);
}

/** A discipline's name, or the stored value if it is not one we know. */
function davidson_group_name(string $group): string
{
    return DAVIDSON_GROUPS[$group] ?? $group;
}

/** Up to six distinct short tags. */
function davidson_tag_list($value): array
{
    if (!is_array($value)) {
        return [];
    }
    $out = [];
    foreach ($value as $raw) {
        $tag = davidson_clean($raw, DAVIDSON_LIMITS['tag']);
        if ($tag !== '' && !in_array($tag, $out, true)) {
            $out[] = $tag;
        }
        if (count($out) >= DAVIDSON_LIMITS['tags']) {
            break;
        }
    }
    return $out;
}

/**
 * Work samples are links, not uploads: three of them, https only, no
 * credentials in the URL, nothing redirect-shaped.
 */
function davidson_link_list($value): array
{
    if (!is_array($value)) {
        return [];
    }
    $out = [];
    foreach ($value as $raw) {
        if (!is_array($raw)) {
            continue;
        }
        $url = davidson_clean($raw['url'] ?? '', DAVIDSON_LIMITS['linkUrl']);
        if ($url === '') {
            continue;
        }
        $parts = wp_parse_url($url);
        if (!$parts || ($parts['scheme'] ?? '') !== 'https') {
            continue;
        }
        if (!empty($parts['user']) || !empty($parts['pass'])) {
            continue;
        }
        $host = $parts['host'] ?? '';
        if (!str_contains($host, '.')) {
            continue;
        }
        $label = davidson_clean($raw['label'] ?? '', DAVIDSON_LIMITS['linkLabel']);
        if ($label === '') {
            $label = preg_replace('/^www\./', '', $host) ?? $host;
        }
        $out[] = ['label' => $label, 'url' => esc_url_raw($url)];
        if (count($out) >= DAVIDSON_LIMITS['links']) {
            break;
        }
    }
    return $out;
}

/**
 * Check a card's fields.
 *
 * Returns ok, the cleaned values, and every error at once rather than making
 * someone fix one field per round trip. With $partial, only the keys actually
 * present are touched, so a card can be edited a field at a time.
 */
function davidson_card_fields(array $input, bool $partial = false): array
{
    $errors = [];
    $value = [];
    $has = static fn (string $key): bool => array_key_exists($key, $input);

    if (!$partial || $has('name')) {
        $value['name'] = davidson_clean($input['name'] ?? '', DAVIDSON_LIMITS['name']);
        if ($value['name'] === '') {
            $errors['name'] = 'Tell us your name.';
        }
    }
    if (!$partial || $has('discipline_group')) {
        $value['discipline_group'] = davidson_clean($input['discipline_group'] ?? '', 20);
        if (!davidson_is_group($value['discipline_group'])) {
            $errors['discipline_group'] = 'Pick a discipline.';
        }
    }
    if (!$partial || $has('region')) {
        $value['region'] = davidson_clean($input['region'] ?? '', DAVIDSON_LIMITS['region']);
        if ($value['region'] === '') {
            $errors['region'] = 'Where are you based?';
        }
    }
    if ($has('role')) {
        $value['role'] = davidson_clean($input['role'], DAVIDSON_LIMITS['role']);
    }
    if ($has('hours')) {
        $hours = davidson_clean($input['hours'], 20);
        $value['hours'] = in_array($hours, DAVIDSON_HOURS, true) ? $hours : '';
    }
    if ($has('bio')) {
        $value['bio'] = davidson_clean_multiline($input['bio'], DAVIDSON_LIMITS['bio']);
    }
    if ($has('tags')) {
        $value['tags'] = davidson_tag_list($input['tags']);
    }
    if ($has('links')) {
        $value['links'] = davidson_link_list($input['links']);
    }
    if ($has('published')) {
        $value['published'] = !empty($input['published']) ? 1 : 0;
    }
    if ($has('consent_marketing')) {
        $value['consent_marketing'] = !empty($input['consent_marketing']) ? 1 : 0;
    }

    return ['ok' => $errors === [], 'value' => $value, 'errors' => $errors];
}

/* ---------------------------------------------------------------- teams -- */

/**
 * How many teams one person may lead.
 *
 * Two, because a person can honestly be part of more than one entry and a
 * limit stops one account filling the board with teams nobody is in.
 */
const DAVIDSON_MAX_TEAMS = 2;

/** Open roles: up to eight, each a discipline and a label for it. */
function davidson_open_role_list($value): array
{
    if (!is_array($value)) {
        return [];
    }

    $out = [];
    foreach ($value as $raw) {
        if (!is_array($raw)) {
            continue;
        }
        $group = davidson_clean($raw['group'] ?? '', 20);
        if (!davidson_is_group($group)) {
            continue;
        }
        $label = davidson_clean($raw['label'] ?? '', DAVIDSON_LIMITS['role']);
        $out[] = [
            'label' => $label !== '' ? $label : DAVIDSON_GROUPS[$group],
            'group' => $group,
        ];
        if (count($out) >= 8) {
            break;
        }
    }
    return $out;
}

/**
 * A team's own fields.
 *
 * The registered architect is required because every Davidson Prize team must
 * include one. The registration is recorded as given and never verified here:
 * checking it is the Foundation's job at entry, not a form's.
 */
function davidson_team_fields(array $input, bool $partial = false): array
{
    $errors = [];
    $value = [];
    $has = static fn (string $key): bool => array_key_exists($key, $input);

    if (!$partial || $has('name')) {
        $value['name'] = davidson_clean($input['name'] ?? '', DAVIDSON_LIMITS['teamName']);
        if ($value['name'] === '') {
            $errors['name'] = 'Give the team a name.';
        }
    }

    if (!$partial || $has('arch_name')) {
        $value['arch_name'] = davidson_clean($input['arch_name'] ?? '', DAVIDSON_LIMITS['name']);
        if ($value['arch_name'] === '') {
            $errors['arch_name'] = 'Name the registered architect.';
        }
    }

    if (!$partial || $has('arch_reg')) {
        $value['arch_reg'] = davidson_clean($input['arch_reg'] ?? '', 40);
        if ($value['arch_reg'] === '') {
            $errors['arch_reg'] = 'Give their ARB or RIAI number.';
        }
    }

    if ($has('angle')) {
        $value['angle'] = davidson_clean_multiline($input['angle'] ?? '', DAVIDSON_LIMITS['angle']);
    }
    if ($has('join_by')) {
        $value['join_by'] = davidson_clean($input['join_by'] ?? '', 40);
    }
    if ($has('status')) {
        $value['status'] = davidson_clean($input['status'] ?? '', 20) === 'complete' ? 'complete' : 'forming';
    }
    if ($has('open_roles')) {
        $value['open_roles'] = davidson_open_role_list($input['open_roles'] ?? []);
    }

    return ['ok' => $errors === [], 'value' => $value, 'errors' => $errors];
}
