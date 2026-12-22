<?php
/**
 * The pages.
 *
 * Shortcodes rather than templates, so the board's pages are ordinary
 * WordPress pages: the Foundation can rename them, move them in the menu, and
 * write their own words above and below the form without touching the plugin.
 * That is the whole point of the rebuild, so the board should not be the one
 * part of the site that only a developer can rearrange.
 *
 * Markup uses the theme's own classes, so the board inherits the design
 * rather than carrying a second one.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/** The result of the last action, as a line at the top of the page. */
function davidson_notice_html(): string
{
    $flash = davidson_read_flash();
    if (empty($flash['message'])) {
        return '';
    }
    return sprintf(
        '<p class="board-notice board-notice--%s" role="status">%s</p>',
        $flash['kind'] === 'error' ? 'error' : 'ok',
        esc_html((string) $flash['message'])
    );
}

/** A field's error, as a line under it. */
function davidson_error_html(string $field): string
{
    $error = davidson_field_error($field);
    return $error === ''
        ? ''
        : sprintf('<span class="board-field__error">%s</span>', esc_html($error));
}

function davidson_group_options(string $selected): string
{
    $out = '<option value="">Choose one</option>';
    foreach (DAVIDSON_GROUPS as $key => $label) {
        $out .= sprintf(
            '<option value="%s"%s>%s</option>',
            esc_attr($key),
            selected($selected, $key, false),
            esc_html($label)
        );
    }
    return $out;
}

function davidson_hours_options(string $selected): string
{
    $out = '<option value="">No preference</option>';
    foreach (DAVIDSON_HOURS as $value) {
        $out .= sprintf(
            '<option value="%s"%s>%s</option>',
            esc_attr($value),
            selected($selected, $value, false),
            esc_html($value)
        );
    }
    return $out;
}

/* -------------------------------------------------------------------------
 * The board
 * ---------------------------------------------------------------------- */

function davidson_board_shortcode(): string
{
    $group = isset($_GET['group']) ? sanitize_key(wp_unslash((string) $_GET['group'])) : '';
    $status = isset($_GET['status']) ? sanitize_key(wp_unslash((string) $_GET['status'])) : '';
    $search = isset($_GET['q']) ? davidson_clean(wp_unslash((string) $_GET['q']), 60) : '';
    $page = max(1, (int) ($_GET['p'] ?? 1));
    $per = 36;

    $cards = davidson_find_cards([
        'group'  => $group,
        'status' => $status,
        'search' => $search,
        'number' => $per + 1,
        'offset' => ($page - 1) * $per,
    ]);

    $more = count($cards) > $per;
    $cards = array_slice($cards, 0, $per);

    ob_start();
    echo davidson_notice_html();
    ?>
    <form class="board-filters txt-uppercase txt-medium" method="get" action="">
        <label class="board-filters__search">
            <span class="screen-reader-text">Search the board</span>
            <input type="search" name="q" value="<?php echo esc_attr($search); ?>"
                   placeholder="Search by role, skill or place" maxlength="60">
        </label>

        <label>
            <span class="screen-reader-text">Discipline</span>
            <select name="group" onchange="this.form.submit()">
                <option value="">All disciplines</option>
                <?php foreach (DAVIDSON_GROUPS as $key => $label) : ?>
                    <option value="<?php echo esc_attr($key); ?>" <?php selected($group, $key); ?>>
                        <?php echo esc_html($label); ?>
                    </option>
                <?php endforeach; ?>
            </select>
        </label>

        <label>
            <span class="screen-reader-text">Looking for</span>
            <select name="status" onchange="this.form.submit()">
                <option value="">Everyone</option>
                <option value="available" <?php selected($status, 'available'); ?>>Looking for a team</option>
                <option value="team" <?php selected($status, 'team'); ?>>Already in a team</option>
            </select>
        </label>

        <button type="submit">Search</button>
        <?php if ($group !== '' || $status !== '' || $search !== '') : ?>
            <a class="board-filters__clear" href="<?php echo esc_url(davidson_board_url()); ?>">Clear</a>
        <?php endif; ?>
    </form>

    <p class="board-count txt-uppercase txt-medium">
        <?php
        printf(
            esc_html(_n('%s person', '%s people', count($cards), 'davidson')),
            esc_html(number_format_i18n(count($cards)))
        );
        echo $more ? ' and more' : '';
        ?>
    </p>

    <?php if (!$cards) : ?>
        <p class="board-empty">Nobody matches that yet. Try fewer filters.</p>
    <?php else : ?>
        <ul class="board-grid">
            <?php foreach ($cards as $card) : ?>
                <?php echo davidson_card_html(davidson_public_card($card)); ?>
            <?php endforeach; ?>
        </ul>
    <?php endif; ?>

    <?php if ($page > 1 || $more) : ?>
        <nav class="board-pages txt-uppercase txt-medium">
            <?php if ($page > 1) : ?>
                <a href="<?php echo esc_url(add_query_arg('p', $page - 1)); ?>">Back</a>
            <?php endif; ?>
            <?php if ($more) : ?>
                <a href="<?php echo esc_url(add_query_arg('p', $page + 1)); ?>">More</a>
            <?php endif; ?>
        </nav>
    <?php endif; ?>
    <?php
    return (string) ob_get_clean();
}
add_shortcode('davidson_board', 'davidson_board_shortcode');

/** One card. Takes a public card: it must never be handed a full one. */
function davidson_card_html(array $card): string
{
    ob_start();
    ?>
    <li class="board-card" id="card-<?php echo (int) $card['id']; ?>">
        <h3 class="board-card__name"><?php echo esc_html($card['name']); ?></h3>

        <?php if ($card['role'] !== '') : ?>
            <p class="board-card__role"><?php echo esc_html($card['role']); ?></p>
        <?php endif; ?>

        <p class="board-card__meta txt-uppercase txt-medium">
            <?php if (!empty(DAVIDSON_GROUPS[$card['discipline_group']])) : ?>
                <span><?php echo esc_html(DAVIDSON_GROUPS[$card['discipline_group']]); ?></span>
            <?php endif; ?>
            <?php if ($card['region'] !== '') : ?>
                <span><?php echo esc_html($card['region']); ?></span>
            <?php endif; ?>
            <?php if ($card['hours'] !== '') : ?>
                <span><?php echo esc_html($card['hours']); ?></span>
            <?php endif; ?>
        </p>

        <?php if ($card['bio'] !== '') : ?>
            <div class="board-card__bio"><?php echo wpautop(esc_html($card['bio'])); ?></div>
        <?php endif; ?>

        <?php if ($card['tags']) : ?>
            <ul class="board-card__tags txt-uppercase txt-medium">
                <?php foreach ($card['tags'] as $tag) : ?>
                    <li><?php echo esc_html($tag); ?></li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>

        <?php if ($card['links']) : ?>
            <ul class="board-card__links">
                <?php foreach ($card['links'] as $link) : ?>
                    <li>
                        <?php
                        // rel="nofollow ugc" because these are member-supplied,
                        // and noopener because they open elsewhere.
                        printf(
                            '<a href="%s" rel="nofollow ugc noopener" target="_blank">%s</a>',
                            esc_url((string) ($link['url'] ?? '')),
                            esc_html((string) ($link['label'] ?? 'Work'))
                        );
                        ?>
                    </li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>

        <?php if ($card['status'] === 'available') : ?>
            <p class="board-card__status txt-uppercase txt-medium">Looking for a team</p>
        <?php endif; ?>

        <?php if (davidson_is_collaborator() && get_current_user_id() !== $card['id']) : ?>
            <?php
            // Reopened, with the message still in it, when a send to this
            // person came back with an error. An introduction is a few
            // sentences someone has thought about; losing it to a failed send
            // means they write it again or give up.
            $failed_here = (int) davidson_field_value('intro_to', 0) === $card['id'];
            ?>
            <details class="board-card__intro" <?php echo $failed_here ? 'open' : ''; ?>>
                <summary class="txt-uppercase txt-medium">Get in touch</summary>
                <form method="post" action="">
                    <?php wp_nonce_field('davidson_intro'); ?>
                    <input type="hidden" name="davidson_action" value="intro">
                    <input type="hidden" name="to" value="<?php echo (int) $card['id']; ?>">
                    <label>
                        <span class="screen-reader-text">Your message</span>
                        <textarea name="message" rows="4" required minlength="20"
                                  maxlength="<?php echo (int) DAVIDSON_LIMITS['message']; ?>"
                                  placeholder="Say who you are and what you are working on."><?php
                            echo $failed_here ? esc_textarea((string) davidson_field_value('intro_message', '')) : '';
                        ?></textarea>
                    </label>
                    <p class="board-card__intro-note">
                        This goes to them by email. You will not see their address,
                        and they will see yours only if they reply.
                    </p>
                    <button type="submit">Send</button>
                </form>
            </details>
        <?php endif; ?>

        <?php if (get_current_user_id() !== $card['id']) : ?>
            <?php
            // Reporting is open to anyone, signed in or not. Someone who has
            // been treated badly by a person on this board should not have to
            // make an account to say so, and the person they would be
            // reporting may be the reason they do not want one.
            //
            // Not on your own card, where it would only invite a mis-click.
            $reported_here = (int) davidson_field_value('report_about', 0) === $card['id'];
            ?>
            <details class="board-card__report" <?php echo $reported_here ? 'open' : ''; ?>>
                <?php
                // txt-uppercase but not txt-medium, which the design sizes at
                // 28.8px: that is the weight "Get in touch" carries, and this
                // control should not match the card's primary action.
                ?>
                <summary class="txt-uppercase">Report this card</summary>
                <form method="post" action="">
                    <?php wp_nonce_field('davidson_report'); ?>
                    <input type="hidden" name="davidson_action" value="report">
                    <input type="hidden" name="about" value="<?php echo (int) $card['id']; ?>">
                    <label>
                        <span class="screen-reader-text">What is wrong with this card?</span>
                        <textarea name="reason" rows="3" required
                                  maxlength="600"
                                  placeholder="A line is enough."><?php
                            echo $reported_here ? esc_textarea((string) davidson_field_value('report_reason', '')) : '';
                        ?></textarea>
                    </label>
                    <?php if (!davidson_is_collaborator()) : ?>
                        <?php echo davidson_turnstile_field(); ?>
                    <?php endif; ?>
                    <p class="board-card__intro-note">
                        This does not hide the card. It tells the people who run
                        the board, and they decide.
                    </p>
                    <button type="submit">Send the report</button>
                </form>
            </details>
        <?php endif; ?>
    </li>
    <?php
    return (string) ob_get_clean();
}

/* -------------------------------------------------------------------------
 * Signing in
 * ---------------------------------------------------------------------- */

function davidson_signin_shortcode(): string
{
    if (davidson_is_collaborator()) {
        return sprintf(
            '<p class="board-notice board-notice--ok">You are signed in. <a href="%s">Your card</a>.</p>',
            esc_url(davidson_board_url('card'))
        );
    }

    ob_start();
    echo davidson_notice_html();
    ?>
    <form class="board-form" method="post" action="">
        <?php wp_nonce_field('davidson_signin'); ?>
        <input type="hidden" name="davidson_action" value="signin">

        <p class="board-form__intro">
            Put in the address you joined with and we will email you a link.
            There is no password to remember.
        </p>

        <div class="board-field">
            <label for="signin-email">Email address</label>
            <input type="email" id="signin-email" name="email" required autocomplete="email"
                   value="<?php echo esc_attr((string) davidson_field_value('email')); ?>">
            <?php echo davidson_error_html('email'); ?>
        </div>

        <?php echo davidson_turnstile_field(); ?>
        <button type="submit">Email me a link</button>
    </form>
    <?php
    return (string) ob_get_clean();
}
add_shortcode('davidson_signin', 'davidson_signin_shortcode');

/* -------------------------------------------------------------------------
 * Joining
 * ---------------------------------------------------------------------- */

function davidson_signup_shortcode(): string
{
    if (davidson_is_collaborator()) {
        return sprintf(
            '<p class="board-notice board-notice--ok">You are already on the board. <a href="%s">Your card</a>.</p>',
            esc_url(davidson_board_url('card'))
        );
    }

    if (!get_option('davidson_signups_open', false)) {
        return '<p class="board-notice">Sign-ups are closed at the moment. '
             . 'They open again with the next prize year.</p>';
    }

    ob_start();
    echo davidson_notice_html();
    ?>
    <form class="board-form" method="post" action="">
        <?php wp_nonce_field('davidson_signup'); ?>
        <input type="hidden" name="davidson_action" value="signup">

        <?php echo davidson_card_fields_html(); ?>

        <div class="board-field">
            <label for="signup-email">Email address</label>
            <input type="email" id="signup-email" name="email" required autocomplete="email"
                   value="<?php echo esc_attr((string) davidson_field_value('email')); ?>">
            <span class="board-field__hint">
                Never shown on the board. Used to sign you in and to pass on introductions.
            </span>
            <?php echo davidson_error_html('email'); ?>
        </div>

        <div class="board-field board-field--check">
            <label>
                <input type="checkbox" name="consent_terms" value="1" required>
                I have read how my information is used.
            </label>
            <?php echo davidson_error_html('consent_terms'); ?>
            <?php
            $notice = (int) get_option('davidson_notice_page', 0);
            if ($notice) {
                printf(
                    '<span class="board-field__hint"><a href="%s" target="_blank">What happens to your information</a></span>',
                    esc_url((string) get_permalink($notice))
                );
            }
            ?>
        </div>

        <div class="board-field board-field--check">
            <label>
                <input type="checkbox" name="consent_marketing" value="1">
                Email me about the Prize. Optional, and you can stop at any time.
            </label>
        </div>

        <?php echo davidson_turnstile_field(); ?>
        <button type="submit">Join the board</button>
    </form>
    <?php
    return (string) ob_get_clean();
}
add_shortcode('davidson_signup', 'davidson_signup_shortcode');

/* -------------------------------------------------------------------------
 * Your own card
 * ---------------------------------------------------------------------- */

function davidson_card_shortcode(): string
{
    if (!davidson_is_collaborator()) {
        return sprintf(
            '<p class="board-notice">Please <a href="%s">sign in</a> to see your card.</p>',
            esc_url(davidson_board_url('signin'))
        );
    }

    $card = davidson_get_card(get_current_user_id());
    if (!$card) {
        return '<p class="board-notice board-notice--error">That account could not be read.</p>';
    }

    ob_start();
    echo davidson_notice_html();
    ?>
    <form class="board-form" method="post" action="">
        <?php wp_nonce_field('davidson_save_card'); ?>
        <input type="hidden" name="davidson_action" value="save_card">

        <?php echo davidson_card_fields_html($card); ?>

        <div class="board-field">
            <label for="card-status">Where you are up to</label>
            <select id="card-status" name="status">
                <option value="available" <?php selected($card['status'], 'available'); ?>>Looking for a team</option>
                <option value="team" <?php selected($card['status'], 'team'); ?>>Already in a team</option>
                <option value="dormant" <?php selected($card['status'], 'dormant'); ?>>Not looking right now</option>
            </select>
        </div>

        <div class="board-field board-field--check">
            <label>
                <input type="checkbox" name="published" value="1" <?php checked($card['published'], 1); ?>>
                Show my card on the board.
            </label>
            <span class="board-field__hint">
                Untick to take it down. Nothing is deleted and you can put it back.
            </span>
        </div>

        <div class="board-field board-field--check">
            <label>
                <input type="checkbox" name="consent_marketing" value="1" <?php checked($card['consent_marketing'], 1); ?>>
                Email me about the Prize.
            </label>
        </div>

        <button type="submit">Save</button>
    </form>

    <?php if ($card['moderation'] !== 'ok') : ?>
        <p class="board-notice board-notice--error">
            Your card is not on the board at the moment while it is looked at.
            You will hear from us.
        </p>
    <?php endif; ?>

    <div class="board-form__footer">
        <form method="post" action="">
            <?php wp_nonce_field('davidson_signout'); ?>
            <input type="hidden" name="davidson_action" value="signout">
            <button type="submit" class="board-link-button">Sign out</button>
        </form>
        <?php
        $privacy = (int) get_option('wp_page_for_privacy_policy', 0);
        if ($privacy) {
            printf(
                '<a href="%s">Get a copy of your information, or have it deleted</a>',
                esc_url((string) get_permalink($privacy))
            );
        }
        ?>
    </div>
    <?php
    return (string) ob_get_clean();
}
add_shortcode('davidson_card', 'davidson_card_shortcode');

/**
 * The fields a card has, shared by joining and editing.
 *
 * One function so the two forms cannot drift apart: a field added to the card
 * appears in both, and a member editing sees the same thing they filled in.
 */
function davidson_card_fields_html(?array $card = null): string
{
    $value = static function (string $field, string $default = '') use ($card): string {
        return (string) davidson_field_value($field, $card[$field] ?? $default);
    };

    $tags = davidson_field_value('tags', $card['tags'] ?? []);
    $tags = is_array($tags) ? implode(', ', $tags) : (string) $tags;

    $links = davidson_field_value('links', $card['links'] ?? []);
    $links = is_array($links) ? $links : [];
    while (count($links) < DAVIDSON_LIMITS['links']) {
        $links[] = ['label' => '', 'url' => ''];
    }

    ob_start();
    ?>
    <div class="board-field">
        <label for="f-name">Your name</label>
        <input type="text" id="f-name" name="name" required maxlength="<?php echo (int) DAVIDSON_LIMITS['name']; ?>"
               autocomplete="name" value="<?php echo esc_attr($value('name')); ?>">
        <?php echo davidson_error_html('name'); ?>
    </div>

    <div class="board-field">
        <label for="f-group">What you do</label>
        <select id="f-group" name="discipline_group" required>
            <?php echo davidson_group_options($value('discipline_group')); ?>
        </select>
        <?php echo davidson_error_html('discipline_group'); ?>
    </div>

    <div class="board-field">
        <label for="f-role">Your role</label>
        <input type="text" id="f-role" name="role" maxlength="<?php echo (int) DAVIDSON_LIMITS['role']; ?>"
               placeholder="Architect, film editor, housing researcher"
               value="<?php echo esc_attr($value('role')); ?>">
        <?php echo davidson_error_html('role'); ?>
    </div>

    <div class="board-field">
        <label for="f-region">Where you are</label>
        <input type="text" id="f-region" name="region" required
               maxlength="<?php echo (int) DAVIDSON_LIMITS['region']; ?>"
               placeholder="London, Manchester, remote"
               value="<?php echo esc_attr($value('region')); ?>">
        <?php echo davidson_error_html('region'); ?>
    </div>

    <div class="board-field">
        <label for="f-hours">Time you can give</label>
        <select id="f-hours" name="hours">
            <?php echo davidson_hours_options($value('hours')); ?>
        </select>
    </div>

    <div class="board-field">
        <label for="f-bio">About you</label>
        <textarea id="f-bio" name="bio" rows="6"
                  maxlength="<?php echo (int) DAVIDSON_LIMITS['bio']; ?>"
                  placeholder="What you work on, and what you would like to work on."><?php
            echo esc_textarea($value('bio'));
        ?></textarea>
        <span class="board-field__hint">
            Up to <?php echo (int) DAVIDSON_LIMITS['bio']; ?> characters.
        </span>
        <?php echo davidson_error_html('bio'); ?>
    </div>

    <div class="board-field">
        <label for="f-tags">Skills</label>
        <input type="text" id="f-tags" name="tags" value="<?php echo esc_attr($tags); ?>"
               placeholder="housing, retrofit, documentary">
        <span class="board-field__hint">
            Separated by commas, up to <?php echo (int) DAVIDSON_LIMITS['tags']; ?>.
        </span>
        <?php echo davidson_error_html('tags'); ?>
    </div>

    <fieldset class="board-field board-field--links">
        <legend>Your work</legend>
        <span class="board-field__hint">
            Up to <?php echo (int) DAVIDSON_LIMITS['links']; ?> links. They have to start https.
        </span>
        <?php foreach (array_slice($links, 0, DAVIDSON_LIMITS['links']) as $i => $link) : ?>
            <div class="board-field__link">
                <label>
                    <span class="screen-reader-text">Link <?php echo (int) $i + 1; ?> name</span>
                    <input type="text" name="link_label[]" placeholder="What it is"
                           maxlength="<?php echo (int) DAVIDSON_LIMITS['linkLabel']; ?>"
                           value="<?php echo esc_attr((string) ($link['label'] ?? '')); ?>">
                </label>
                <label>
                    <span class="screen-reader-text">Link <?php echo (int) $i + 1; ?> address</span>
                    <input type="url" name="link_url[]" placeholder="https://"
                           maxlength="<?php echo (int) DAVIDSON_LIMITS['linkUrl']; ?>"
                           value="<?php echo esc_attr((string) ($link['url'] ?? '')); ?>">
                </label>
            </div>
        <?php endforeach; ?>
        <?php echo davidson_error_html('links'); ?>
    </fieldset>
    <?php
    return (string) ob_get_clean();
}
