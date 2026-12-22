<?php
/**
 * The team pages.
 *
 * One shortcode and one page rather than a page each, because a team is not a
 * public post type: it has no permalink of its own and should not be in the
 * sitemap or turn up in a search of the site. The page shows the index, one
 * team, the form to start one, or an invitation to answer, by what is in the
 * query.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/** A team's address on the teams page. */
function davidson_team_url(int $team_id): string
{
    return $team_id > 0
        ? add_query_arg('team', $team_id, davidson_board_url('teams'))
        : davidson_board_url('teams');
}

function davidson_teams_shortcode(): string
{
    // An invitation first: someone following a link from their email has not
    // come to browse, and the answer should be the first thing they see.
    if (!empty($_GET['davidson_claim'])) {
        return davidson_claim_html(sanitize_text_field(wp_unslash((string) $_GET['davidson_claim'])));
    }

    $team_id = (int) ($_GET['team'] ?? 0);
    if ($team_id > 0) {
        return davidson_team_html($team_id);
    }

    return davidson_teams_index_html();
}
add_shortcode('davidson_teams', 'davidson_teams_shortcode');

/* ---------------------------------------------------------------- index -- */

function davidson_teams_index_html(): string
{
    $needs = isset($_GET['needs']) ? sanitize_key(wp_unslash((string) $_GET['needs'])) : '';
    $teams = davidson_find_teams(['needs' => $needs, 'status' => 'forming']);

    ob_start();
    echo davidson_notice_html();
    ?>
    <form class="board-filters txt-uppercase txt-medium" method="get" action="">
        <label>
            <span class="screen-reader-text">Looking for</span>
            <select name="needs" onchange="this.form.submit()">
                <option value="">Teams looking for anyone</option>
                <?php foreach (DAVIDSON_GROUPS as $key => $label) : ?>
                    <option value="<?php echo esc_attr($key); ?>" <?php selected($needs, $key); ?>>
                        Looking for <?php echo esc_html(strtolower($label)); ?>
                    </option>
                <?php endforeach; ?>
            </select>
        </label>
        <button type="submit">Search</button>
        <?php if ($needs !== '') : ?>
            <a class="board-filters__clear" href="<?php echo esc_url(davidson_board_url('teams')); ?>">Clear</a>
        <?php endif; ?>
    </form>

    <?php if (!$teams) : ?>
        <p class="board-empty">No teams are looking for that yet.</p>
    <?php else : ?>
        <ul class="board-grid">
            <?php foreach ($teams as $team) : ?>
                <li class="board-card">
                    <h3 class="board-card__name">
                        <a href="<?php echo esc_url(davidson_team_url($team['id'])); ?>">
                            <?php echo esc_html($team['name']); ?>
                        </a>
                    </h3>
                    <p class="board-card__role">Led by <?php echo esc_html($team['lead_name']); ?></p>

                    <?php if ($team['angle'] !== '') : ?>
                        <div class="board-card__bio"><?php echo wpautop(esc_html($team['angle'])); ?></div>
                    <?php endif; ?>

                    <p class="board-card__meta txt-uppercase txt-medium">
                        <span><?php
                            $n = count($team['members']) + 1;
                            printf(esc_html(_n('%s person', '%s people', $n, 'davidson')), esc_html((string) $n));
                        ?></span>
                        <?php if ($team['join_by'] !== '') : ?>
                            <span>Join by <?php echo esc_html($team['join_by']); ?></span>
                        <?php endif; ?>
                    </p>

                    <?php if ($team['open_roles']) : ?>
                        <p class="board-card__status txt-uppercase txt-medium">Looking for</p>
                        <ul class="board-card__tags txt-uppercase txt-medium">
                            <?php foreach ($team['open_roles'] as $role) : ?>
                                <li><?php echo esc_html($role['label']); ?></li>
                            <?php endforeach; ?>
                        </ul>
                    <?php endif; ?>
                </li>
            <?php endforeach; ?>
        </ul>
    <?php endif; ?>

    <?php echo davidson_start_team_html(); ?>
    <?php
    return (string) ob_get_clean();
}

/** The form to start a team, or the reason there isn't one. */
function davidson_start_team_html(): string
{
    if (!davidson_is_collaborator()) {
        return sprintf(
            '<p class="board-notice">To start a team, <a href="%s">sign in</a> or <a href="%s">join the board</a>.</p>',
            esc_url(davidson_board_url('signin')),
            esc_url(davidson_board_url('signup'))
        );
    }

    $led = davidson_teams_led(get_current_user_id());
    if ($led >= DAVIDSON_MAX_TEAMS) {
        return sprintf(
            '<p class="board-notice">You lead %d teams this year, which is the limit.</p>',
            (int) $led
        );
    }

    ob_start();
    ?>
    <details class="board-start" <?php echo davidson_has_flash_form() ? 'open' : ''; ?>>
        <summary class="txt-uppercase txt-medium">Start a team</summary>
        <form class="board-form" method="post" action="">
            <?php wp_nonce_field('davidson_create_team'); ?>
            <input type="hidden" name="davidson_action" value="create_team">
            <?php echo davidson_team_fields_html(); ?>
            <button type="submit">Start the team</button>
        </form>
    </details>
    <?php
    return (string) ob_get_clean();
}

/* ----------------------------------------------------------- one team -- */

function davidson_team_html(int $team_id): string
{
    $team = davidson_get_team($team_id);
    if (!$team || (!$team['published'] && !davidson_can_edit_team($team_id))) {
        return '<p class="board-notice board-notice--error">That team is not here. '
             . sprintf('<a href="%s">All teams</a>.', esc_url(davidson_board_url('teams')))
             . '</p>';
    }

    $mine = davidson_can_edit_team($team_id);

    ob_start();
    echo davidson_notice_html();
    ?>
    <p class="board-back txt-uppercase txt-medium">
        <a href="<?php echo esc_url(davidson_board_url('teams')); ?>">All teams</a>
    </p>

    <div class="board-team">
        <h2 class="board-team__name"><?php echo esc_html($team['name']); ?></h2>
        <p class="board-team__lead">Led by <?php echo esc_html($team['lead_name']); ?></p>

        <?php if ($team['angle'] !== '') : ?>
            <div class="board-team__angle"><?php echo wpautop(esc_html($team['angle'])); ?></div>
        <?php endif; ?>

        <dl class="board-team__facts txt-uppercase txt-medium">
            <div>
                <dt>Registered architect</dt>
                <dd><?php echo esc_html($team['arch_name']); ?><?php
                    // The registration number is shown to the team and to the
                    // Foundation, not to the public: it identifies a named
                    // professional and the board has no reason to publish it.
                    if ($mine && $team['arch_reg'] !== '') {
                        echo ' (' . esc_html($team['arch_reg']) . ')';
                    }
                ?></dd>
            </div>
            <div>
                <dt>Status</dt>
                <dd><?php echo $team['status'] === 'complete' ? 'Complete' : 'Still forming'; ?></dd>
            </div>
            <?php if ($team['join_by'] !== '') : ?>
                <div>
                    <dt>Join by</dt>
                    <dd><?php echo esc_html($team['join_by']); ?></dd>
                </div>
            <?php endif; ?>
        </dl>

        <h3 class="board-team__heading txt-uppercase txt-medium">Who is in it</h3>
        <ul class="board-team__members">
            <li>
                <span class="board-team__member-name"><?php echo esc_html($team['lead_name']); ?></span>
                <span class="board-team__member-role txt-uppercase txt-medium">Lead</span>
            </li>
            <?php foreach ($team['members'] as $member) : ?>
                <li>
                    <span class="board-team__member-name"><?php echo esc_html($member['name']); ?></span>
                    <?php if ($member['role'] !== '') : ?>
                        <span class="board-team__member-role txt-uppercase txt-medium">
                            <?php echo esc_html($member['role']); ?>
                        </span>
                    <?php endif; ?>
                </li>
            <?php endforeach; ?>
        </ul>

        <?php if ($team['open_roles']) : ?>
            <h3 class="board-team__heading txt-uppercase txt-medium">Still looking for</h3>
            <ul class="board-card__tags txt-uppercase txt-medium">
                <?php foreach ($team['open_roles'] as $role) : ?>
                    <li><?php echo esc_html($role['label']); ?></li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>
    </div>

    <?php if ($mine) : ?>
        <?php echo davidson_team_admin_html($team); ?>
    <?php endif; ?>
    <?php
    return (string) ob_get_clean();
}

/** What a lead sees under their own team. */
function davidson_team_admin_html(array $team): string
{
    $pending = array_filter(
        davidson_team_members($team['id']),
        static fn (array $m): bool => ($m['state'] ?? '') === 'pending'
    );

    ob_start();
    ?>
    <div class="board-team__admin">
        <h3 class="board-team__heading txt-uppercase txt-medium">Ask someone to join</h3>

        <?php if ($pending) : ?>
            <p class="board-team__waiting">Waiting on an answer from
                <?php echo esc_html(implode(', ', array_column($pending, 'name'))); ?>.
                Their names are not shown on the team until they confirm.</p>
        <?php endif; ?>

        <form class="board-form" method="post" action="">
            <?php wp_nonce_field('davidson_invite'); ?>
            <input type="hidden" name="davidson_action" value="invite">
            <input type="hidden" name="team" value="<?php echo (int) $team['id']; ?>">

            <div class="board-field">
                <label for="m-name">Their name</label>
                <input type="text" id="m-name" name="member_name" required
                       maxlength="<?php echo (int) DAVIDSON_LIMITS['name']; ?>">
            </div>
            <div class="board-field">
                <label for="m-email">Their email address</label>
                <input type="email" id="m-email" name="member_email" required>
                <span class="board-field__hint">
                    They get one message asking whether they are in. Nothing is shown
                    publicly until they say yes, and their address is dropped once they do.
                </span>
            </div>
            <div class="board-field">
                <label for="m-role">What they would do</label>
                <input type="text" id="m-role" name="member_role"
                       maxlength="<?php echo (int) DAVIDSON_LIMITS['role']; ?>">
            </div>
            <div class="board-field">
                <label for="m-group">Their discipline</label>
                <select id="m-group" name="member_group">
                    <?php echo davidson_group_options(''); ?>
                </select>
            </div>

            <button type="submit">Send the invitation</button>
        </form>

        <?php echo davidson_team_members_admin_html($team['id']); ?>

        <h3 class="board-team__heading txt-uppercase txt-medium">Change the team</h3>
        <form class="board-form" method="post" action="">
            <?php wp_nonce_field('davidson_save_team'); ?>
            <input type="hidden" name="davidson_action" value="save_team">
            <input type="hidden" name="team" value="<?php echo (int) $team['id']; ?>">
            <?php echo davidson_team_fields_html($team); ?>

            <div class="board-field">
                <label for="t-status">Where the team is up to</label>
                <select id="t-status" name="status">
                    <option value="forming" <?php selected($team['status'], 'forming'); ?>>
                        Still forming, and shown on the teams page
                    </option>
                    <option value="complete" <?php selected($team['status'], 'complete'); ?>>
                        Complete, and off the teams page
                    </option>
                </select>
            </div>

            <button type="submit">Save</button>
        </form>
    </div>
    <?php
    return (string) ob_get_clean();
}

/** The list a lead can remove people from. */
function davidson_team_members_admin_html(int $team_id): string
{
    $members = davidson_team_members($team_id);
    if (!$members) {
        return '';
    }

    ob_start();
    ?>
    <h3 class="board-team__heading txt-uppercase txt-medium">Everyone asked</h3>
    <ul class="board-team__roster">
        <?php foreach ($members as $i => $member) : ?>
            <li>
                <span class="board-team__member-name"><?php echo esc_html((string) ($member['name'] ?? '')); ?></span>
                <span class="board-team__member-role txt-uppercase txt-medium">
                    <?php echo ($member['state'] ?? '') === 'confirmed' ? 'Confirmed' : 'Waiting'; ?>
                </span>
                <form method="post" action="">
                    <?php wp_nonce_field('davidson_remove_member'); ?>
                    <input type="hidden" name="davidson_action" value="remove_member">
                    <input type="hidden" name="team" value="<?php echo (int) $team_id; ?>">
                    <input type="hidden" name="member" value="<?php echo (int) $i; ?>">
                    <button type="submit" class="board-link-button">Remove</button>
                </form>
            </li>
        <?php endforeach; ?>
    </ul>
    <?php
    return (string) ob_get_clean();
}

/* ----------------------------------------------------- an invitation -- */

/**
 * Answering an invitation.
 *
 * Two buttons and nothing else to do. Both are POSTs with a nonce, because a
 * GET that confirms a membership would be followed by every link checker and
 * mail scanner between the lead and the person they asked.
 */
function davidson_claim_html(string $token): string
{
    $found = davidson_find_invitation($token);
    if (!$found) {
        return '<p class="board-notice board-notice--error">That link is no longer good. '
             . 'It may have been used already, or the team may have taken the name off. '
             . sprintf('<a href="%s">All teams</a>.', esc_url(davidson_board_url('teams')))
             . '</p>';
    }

    $team = davidson_get_team($found['team_id']);
    $member = $found['member'];

    ob_start();
    ?>
    <div class="board-claim">
        <p class="board-claim__intro">
            <strong><?php echo esc_html($team['lead_name']); ?></strong> has named you as part of
            <strong><?php echo esc_html($team['name']); ?></strong><?php
                if (($member['role'] ?? '') !== '') {
                    echo ', as ' . esc_html((string) $member['role']);
                }
            ?>.
        </p>

        <?php if ($team['angle'] !== '') : ?>
            <div class="board-claim__angle"><?php echo wpautop(esc_html($team['angle'])); ?></div>
        <?php endif; ?>

        <p class="board-claim__note">
            Nothing about you is shown publicly unless you say yes. If you say no,
            your name is taken off and no record is left on the team that you were asked.
        </p>

        <div class="board-claim__answers">
            <form method="post" action="">
                <?php wp_nonce_field('davidson_claim'); ?>
                <input type="hidden" name="davidson_action" value="claim">
                <input type="hidden" name="token" value="<?php echo esc_attr($token); ?>">
                <input type="hidden" name="answer" value="yes">
                <button type="submit">Yes, I am in this team</button>
            </form>

            <form method="post" action="">
                <?php wp_nonce_field('davidson_claim'); ?>
                <input type="hidden" name="davidson_action" value="claim">
                <input type="hidden" name="token" value="<?php echo esc_attr($token); ?>">
                <input type="hidden" name="answer" value="no">
                <button type="submit" class="board-link-button">No, take my name off</button>
            </form>
        </div>
    </div>
    <?php
    return (string) ob_get_clean();
}

/* ---------------------------------------------------------------- form -- */

/** A team's fields, shared by starting one and changing one. */
function davidson_team_fields_html(?array $team = null): string
{
    $value = static function (string $field) use ($team): string {
        return (string) davidson_field_value($field, $team[$field] ?? '');
    };

    $roles = davidson_field_value('open_roles', $team['open_roles'] ?? []);
    $roles = is_array($roles) ? $roles : [];
    while (count($roles) < 4) {
        $roles[] = ['group' => '', 'label' => ''];
    }

    ob_start();
    ?>
    <div class="board-field">
        <label for="t-name">The team's name</label>
        <input type="text" id="t-name" name="name" required
               maxlength="<?php echo (int) DAVIDSON_LIMITS['teamName']; ?>"
               value="<?php echo esc_attr($value('name')); ?>">
        <?php echo davidson_error_html('name'); ?>
    </div>

    <div class="board-field">
        <label for="t-arch">The registered architect</label>
        <input type="text" id="t-arch" name="arch_name" required
               maxlength="<?php echo (int) DAVIDSON_LIMITS['name']; ?>"
               value="<?php echo esc_attr($value('arch_name')); ?>">
        <span class="board-field__hint">Every entry needs one.</span>
        <?php echo davidson_error_html('arch_name'); ?>
    </div>

    <div class="board-field">
        <label for="t-reg">Their ARB or RIAI number</label>
        <input type="text" id="t-reg" name="arch_reg" required maxlength="40"
               value="<?php echo esc_attr($value('arch_reg')); ?>">
        <span class="board-field__hint">
            Shown to your team and to the Foundation, not on the public page.
        </span>
        <?php echo davidson_error_html('arch_reg'); ?>
    </div>

    <div class="board-field">
        <label for="t-angle">What the team is going after</label>
        <textarea id="t-angle" name="angle" rows="4"
                  maxlength="<?php echo (int) DAVIDSON_LIMITS['angle']; ?>"
                  placeholder="The idea you want to work on, in a sentence or two."><?php
            echo esc_textarea($value('angle'));
        ?></textarea>
        <span class="board-field__hint">
            Up to <?php echo (int) DAVIDSON_LIMITS['angle']; ?> characters.
        </span>
    </div>

    <div class="board-field">
        <label for="t-by">Join by</label>
        <input type="text" id="t-by" name="join_by" maxlength="40"
               placeholder="End of January" value="<?php echo esc_attr($value('join_by')); ?>">
    </div>

    <fieldset class="board-field board-field--links">
        <legend>Who you are still looking for</legend>
        <span class="board-field__hint">Up to eight.</span>
        <?php foreach (array_slice($roles, 0, 8) as $i => $role) : ?>
            <div class="board-field__link">
                <label>
                    <span class="screen-reader-text">Role <?php echo (int) $i + 1; ?> discipline</span>
                    <select name="role_group[]">
                        <option value="">Not looking</option>
                        <?php foreach (DAVIDSON_GROUPS as $key => $label) : ?>
                            <option value="<?php echo esc_attr($key); ?>"
                                <?php selected((string) ($role['group'] ?? ''), $key); ?>>
                                <?php echo esc_html($label); ?>
                            </option>
                        <?php endforeach; ?>
                    </select>
                </label>
                <label>
                    <span class="screen-reader-text">Role <?php echo (int) $i + 1; ?> description</span>
                    <input type="text" name="role_label[]" placeholder="What they would do"
                           maxlength="<?php echo (int) DAVIDSON_LIMITS['role']; ?>"
                           value="<?php echo esc_attr((string) ($role['label'] ?? '')); ?>">
                </label>
            </div>
        <?php endforeach; ?>
    </fieldset>
    <?php
    return (string) ob_get_clean();
}
