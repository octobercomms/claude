<?php
/**
 * The home page's standing content, and the judge block.
 *
 * The text here is not a fact about the prize, so it does not belong on the
 * prize_year record. It is seeded by tools/import-home.php and edited in the
 * Customiser, under Home page, so Caro can change the hero line or the About
 * paragraphs without a developer.
 */

declare(strict_types=1);

/**
 * A heading with its line breaks kept.
 *
 * The design breaks its headings by hand rather than letting them flow:
 * "Latest / Stories", "About the / Davidson / Prize". The same words at the
 * same width sit on fewer lines without those breaks, which changes the height
 * of the band each one heads, so an editor types the break as a new line and
 * it is rendered as one.
 */
function davidson_heading(string $text): string
{
    $lines = preg_split('/\R/', trim($text)) ?: [];
    $lines = array_filter(array_map('trim', $lines), static fn ($line): bool => $line !== '');

    return implode('<br>', array_map('esc_html', $lines));
}

/**
 * Every home page field, with the stored values filled in.
 */
function davidson_home_content(): array
{
    $stored = get_option('davidson_home', []);
    $stored = is_array($stored) ? $stored : [];

    $defaults = [
        'hero_heading'       => '',
        'intro_paragraphs'   => [],
        'intro_button_text'  => '',
        'intro_button_url'   => '',
        'theme_button_text'  => '',
        'feature_image'      => 0,
        'feature_caption'    => '',
        'judges_heading'     => '',
        'stories_heading'    => '',
        'about_heading'      => '',
        'about_paragraphs'   => [],
        'about_button_text'  => '',
        'about_button_url'   => '',
        'about_image'        => 0,
        'about_caption'      => '',
        'newsletter_heading' => '',
        'newsletter_heading_mobile' => '',
        'newsletter_blurb'   => '',
        'newsletter_placeholder' => '',
        'newsletter_honeypot' => '',
        'newsletter_submit'  => '',
        'footer_charity'     => '',
    ];

    $home = array_merge($defaults, $stored);

    foreach (['intro_paragraphs', 'about_paragraphs'] as $key) {
        $home[$key] = is_array($home[$key]) ? array_values(array_filter($home[$key])) : [];
    }
    foreach (['feature_image', 'about_image'] as $key) {
        $home[$key] = (int) $home[$key];
    }

    return $home;
}

/**
 * Writes one field back, leaving the rest of the option alone.
 */
function davidson_home_set(string $key, $value): void
{
    $home = get_option('davidson_home', []);
    $home = is_array($home) ? $home : [];
    $home[$key] = $value;
    update_option('davidson_home', $home, false);
}

/**
 * The fields the Customiser offers, in the order they appear on the page.
 *
 * Paragraph fields are edited as plain text, one paragraph a line, because a
 * textarea is the one control a non-technical editor can use without being
 * taught anything first.
 */
function davidson_home_fields(): array
{
    return [
        'hero_heading'       => [__('Hero headline', 'davidson'), 'text'],
        'hero_video'         => [__('Hero video', 'davidson'), 'video'],
        'intro_paragraphs'   => [__('Intro, one paragraph a line', 'davidson'), 'lines'],
        'intro_button_text'  => [__('Intro button text', 'davidson'), 'text'],
        'intro_button_url'   => [__('Intro button link', 'davidson'), 'url'],
        'judges_heading'     => [__('Judges heading, one line break a line', 'davidson'), 'heading'],
        'stories_heading'    => [__('Stories heading, one line break a line', 'davidson'), 'heading'],
        'about_heading'      => [__('About heading, one line break a line', 'davidson'), 'heading'],
        'about_paragraphs'   => [__('About text, one paragraph a line', 'davidson'), 'lines'],
        'about_button_text'  => [__('About button text', 'davidson'), 'text'],
        'about_button_url'   => [__('About button link', 'davidson'), 'url'],
        'about_caption'      => [__('About image caption', 'davidson'), 'text'],
        'newsletter_heading' => [__('Newsletter heading, one line break a line', 'davidson'), 'heading'],
        'newsletter_heading_mobile' => [__('Newsletter heading on a phone', 'davidson'), 'heading'],
        'newsletter_blurb'   => [__('Newsletter blurb', 'davidson'), 'text'],
        'newsletter_placeholder' => [__('Email field placeholder', 'davidson'), 'text'],
        'newsletter_submit'  => [__('Newsletter button', 'davidson'), 'text'],
        'footer_charity'     => [__('Footer charity line', 'davidson'), 'text'],
    ];
}

/**
 * The Mailchimp list the footer form posts to.
 *
 * Stored on its own rather than inside davidson_home, because it is a setting
 * rather than words on the page, and the importer must never overwrite it.
 */
function davidson_customise_newsletter(WP_Customize_Manager $wp_customize): void
{
    $wp_customize->add_setting('davidson_mailchimp_action', [
        'type'              => 'option',
        'capability'        => 'manage_options',
        'sanitize_callback' => 'esc_url_raw',
        'default'           => '',
    ]);

    $wp_customize->add_control('davidson_mailchimp_action', [
        'label'       => __('Mailchimp form URL', 'davidson'),
        'description' => __('The list\'s post URL. Until this is set the signup form says it is not connected rather than dropping the address.', 'davidson'),
        'section'     => 'davidson_home',
        'type'        => 'url',
    ]);
}
add_action('customize_register', 'davidson_customise_newsletter');

/**
 * Registers the Home page section.
 *
 * The settings are stored in one option rather than one each, so the import
 * and the Customiser write the same row and cannot drift apart. That needs
 * type 'option' with a custom getter and setter, which is what the filters
 * below are for.
 */
function davidson_customise_home(WP_Customize_Manager $wp_customize): void
{
    $wp_customize->add_section('davidson_home', [
        'title'       => __('Home page', 'davidson'),
        'priority'    => 35,
        'description' => __('The standing words on the home page. Facts about the prize itself are edited on the prize year.', 'davidson'),
    ]);

    foreach (davidson_home_fields() as $key => [$label, $kind]) {
        $setting = 'davidson_home[' . $key . ']';

        $wp_customize->add_setting($setting, [
            'type'              => 'option',
            'capability'        => 'edit_theme_options',
            'sanitize_callback' => $kind === 'url'
                ? 'esc_url_raw'
                : ($kind === 'video' ? 'absint'
                    : ($kind === 'lines' ? 'davidson_home_sanitise_lines'
                        : ($kind === 'heading' ? 'davidson_home_sanitise_heading' : 'wp_kses_post'))),
        ]);

        if ($kind === 'video') {
            // A media control rather than a box to paste a URL into: it picks
            // from the library and stores the attachment's id, so the video
            // keeps working when the site moves to another domain, which a
            // stored URL would not.
            $wp_customize->add_control(new WP_Customize_Media_Control($wp_customize, $setting, [
                'label'       => $label,
                'section'     => 'davidson_home',
                'mime_type'   => 'video',
                'description' => __('Plays full screen behind the headline, muted. Leave it empty for no video.', 'davidson'),
            ]));

            continue;
        }

        $wp_customize->add_control($setting, [
            'label'   => $label,
            'section' => 'davidson_home',
            'type'    => in_array($kind, ['lines', 'heading'], true)
                ? 'textarea'
                : ($kind === 'url' ? 'url' : 'text'),
        ]);
    }
}
add_action('customize_register', 'davidson_customise_home');

/**
 * A heading typed over several lines, kept as plain text with its breaks.
 */
function davidson_home_sanitise_heading($value): string
{
    $lines = preg_split('/\R/', (string) $value) ?: [];
    $lines = array_filter(array_map(
        static fn ($line): string => trim(sanitize_text_field($line)),
        $lines
    ), static fn ($line): bool => $line !== '');

    return implode("\n", $lines);
}

/**
 * A textarea of paragraphs, cleaned and split on the line breaks.
 */
function davidson_home_sanitise_lines($value): array
{
    if (is_array($value)) {
        $value = implode("\n", $value);
    }
    $lines = preg_split('/\R+/', (string) $value) ?: [];

    return array_values(array_filter(array_map(
        static fn ($line): string => trim(wp_kses_post($line)),
        $lines
    ), static fn ($line): bool => $line !== ''));
}

/**
 * Renders one judge, in the markup the stylesheet is written for.
 *
 * Above 767px the photograph and the biography are both shown. Below it both
 * are hidden and the chevron opens them, which is what `is-open` is for.
 */
function davidson_judge_block(array $seat): void
{
    $judge = get_post((int) ($seat['judge_id'] ?? 0));
    if (!$judge) {
        return;
    }

    $role = trim((string) ($seat['role'] ?? ''));
    $organisation = trim((string) ($seat['organisation'] ?? ''));
    $url = trim((string) ($seat['url'] ?? ''));
    $bio = trim((string) $judge->post_content);
    $photo_id = (int) get_post_thumbnail_id($judge);
    ?>
    <div class="judge margin-bottom toggle-parent reveal">
        <div class="judge__profile">
            <div class="judge__profile__txt txt-medium">
                <h5 class="judge__name txt-uppercase"><?php echo esc_html($judge->post_title); ?></h5>
                <?php if ($role !== '') : ?>
                    <span class="judge__role"><?php echo esc_html($role); ?></span>
                <?php endif; ?>
                <?php if ($organisation !== '') : ?>
                    <?php if ($url !== '') : ?>
                        <a href="<?php echo esc_url($url); ?>" class="judge__company" target="_blank" rel="noopener">
                            <?php echo esc_html($organisation); ?>
                        </a>
                    <?php else : ?>
                        <span class="judge__company"><?php echo esc_html($organisation); ?></span>
                    <?php endif; ?>
                <?php endif; ?>
                <?php if ($bio !== '') : ?>
                    <button type="button" class="judge__toggle" aria-expanded="false">
                        <span class="screen-reader-text">
                            <?php
                            /* translators: %s: the judge's name. */
                            printf(esc_html__('Show more about %s', 'davidson'), esc_html($judge->post_title));
                            ?>
                        </span>
                        <svg class="toggle" width="21" height="12" viewBox="0 0 21 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
                            <path d="M1 1l9.5 9L20 1" stroke="currentColor" stroke-width="2" fill="none" fill-rule="evenodd"></path>
                        </svg>
                    </button>
                <?php endif; ?>
            </div>
            <?php if ($photo_id) : ?>
                <div class="judge__profile__img">
                    <figure class="reveal">
                        <?php
                        $meta = wp_get_attachment_metadata($photo_id);
                        $ratio = (!empty($meta['width']) && !empty($meta['height']))
                            ? ($meta['height'] / $meta['width']) * 100
                            : 125.0;
                        ?>
                        <picture class="img-wrapper" style="padding-bottom: <?php echo esc_attr(number_format($ratio, 4, '.', '')); ?>%">
                            <?php
                            echo wp_get_attachment_image($photo_id, 'medium', false, [
                                'alt'     => davidson_alt($photo_id),
                                'loading' => 'lazy',
                            ]);
                            ?>
                        </picture>
                    </figure>
                </div>
            <?php endif; ?>
        </div>
        <?php if ($bio !== '') : ?>
            <div class="judge__bio txt-medium"><?php echo apply_filters('the_content', $bio); ?></div>
        <?php endif; ?>
    </div>
    <?php
}
