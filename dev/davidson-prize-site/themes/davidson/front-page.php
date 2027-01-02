<?php
/**
 * The home page.
 *
 * Laid out as the live site lays it out: a hero, an intro panel, then one
 * purple band holding the theme, a full-bleed image and the judges, then the
 * green stories band and the amber About band.
 *
 * Facts about the current prize come from the prize_year record, so the
 * deadline cannot disagree with itself the way it does on the live site, where
 * the same date reads "Thursday 02 March 2026" on the home page and "Monday 02
 * March 2026" on /the-prize. Standing copy that is not a fact about the prize
 * (the hero headline, the intro, the About band) comes from the Customiser, so
 * it can be edited without a developer.
 */

declare(strict_types=1);

get_header();

$home = davidson_home_content();

$year = davidson_current_year();
$year_id = $year ? (int) $year->ID : 0;
$label = $year_id ? (string) (get_post_meta($year_id, 'year', true) ?: $year->post_name) : '';
$theme_title = $year_id ? (string) get_post_meta($year_id, 'theme_title', true) : '';
$theme_statement = $year_id ? (string) get_post_meta($year_id, 'theme_statement', true) : '';
$prize_main = $year_id ? (string) get_post_meta($year_id, 'prize_main', true) : '';
$jury = $year_id ? davidson_meta_list($year_id, 'jury') : [];
$advisors = $year_id ? davidson_meta_list($year_id, 'expert_advisors') : [];

$hero_heading = $home['hero_heading'] !== ''
    ? $home['hero_heading']
    : trim($label . ' theme: ' . $theme_title, ' :');
?>

<section class="header-intro wrapper">
    <?php
    // The stylesheet already carries the rule for this: .home .header-intro
    // video is positioned, full height, object-fit cover and behind the
    // headline at z-index -1. Nothing here needs its own styling.
    //
    // muted and autoplay are what live sets. playsinline is added: without it
    // an iPhone refuses to play a video inline at all, so live's hero simply
    // does not run there. There is no loop, which is live's choice, and no
    // controls, because it carries no sound and nothing to hear.
    $hero_video = (int) ($home['hero_video'] ?? 0);
    $hero_video_src = $hero_video ? (string) wp_get_attachment_url($hero_video) : '';

    if ($hero_video_src !== '') :
        ?>
        <video muted autoplay playsinline preload="auto" aria-hidden="true">
            <source src="<?php echo esc_url($hero_video_src); ?>" type="<?php echo esc_attr((string) get_post_mime_type($hero_video)); ?>">
        </video>
    <?php endif; ?>

    <?php
    $hero_id = $year_id ? (int) get_post_thumbnail_id($year_id) : 0;
    if ($hero_id) :
        ?>
        <figure class="hero">
            <?php
            echo wp_get_attachment_image($hero_id, 'full', false, [
                'alt'           => davidson_alt($hero_id),
                'fetchpriority' => 'high',
            ]);
            ?>
        </figure>
    <?php endif; ?>

    <?php if ($hero_heading !== '') : ?>
        <div class="txt-medium">
            <h2 class="txt-uppercase"><?php echo esc_html($hero_heading); ?></h2>
        </div>
    <?php endif; ?>
</section>

<?php if ($home['intro_paragraphs'] || $home['intro_button_text'] !== '') : ?>
    <section class="intro columns columns--right wrapper">
        <div class="txt-medium">
            <?php if ($home['intro_paragraphs']) : ?>
                <div class="txt-medium">
                    <?php foreach ($home['intro_paragraphs'] as $paragraph) : ?>
                        <p><?php echo wp_kses_post($paragraph); ?></p>
                    <?php endforeach; ?>
                </div>
            <?php endif; ?>

            <?php if ($home['intro_button_text'] !== '' && $home['intro_button_url'] !== '') : ?>
                <a class="button margin-top" href="<?php echo esc_url($home['intro_button_url']); ?>">
                    <?php echo esc_html($home['intro_button_text']); ?>
                </a>
            <?php endif; ?>
        </div>
    </section>
<?php endif; ?>

<?php
// One purple band, as on the live site. Splitting it into a section per block
// drew an extra diagonal divider between each of them.
$has_theme = $theme_statement !== '' || $theme_title !== '';
$has_judges = (bool) ($jury || $advisors);

if ($has_theme || $has_judges || $home['feature_image']) :
    ?>
    <section class="slant slant--awards">
        <?php if ($has_theme) : ?>
            <div class="columns wrapper large-margin-bottom">
                <div class="is-sticky reveal">
                    <h3 class="txt-large txt-uppercase small-margin-bottom">
                        <?php
                        // The break after the colon is the design's, not the
                        // browser's: live writes "2026 Theme: <br> Changing
                        // the Game", and the words flow onto fewer lines
                        // without it.
                        echo davidson_heading(trim($label . " theme:\n" . $theme_title, " :\n"));
                        ?>
                    </h3>
                    <?php if ($year_id) : ?>
                        <a class="button" href="<?php echo esc_url(get_permalink($year_id)); ?>">
                            <?php echo esc_html($home['theme_button_text'] !== '' ? $home['theme_button_text'] : __('Read more', 'davidson')); ?>
                        </a>
                    <?php endif; ?>
                </div>
                <div>
                    <div class="txt-medium margin-bottom reveal">
                        <?php if ($theme_statement !== '') : ?>
                            <p><?php echo esc_html($theme_statement); ?></p>
                        <?php endif; ?>
                        <?php if ($prize_main !== '') : ?>
                            <p class="txt-uppercase"><?php echo esc_html($prize_main); ?> prize</p>
                        <?php endif; ?>
                    </div>
                </div>
            </div>
        <?php endif; ?>

        <?php
        // The one full-bleed image on the page. It is what breaks up a band
        // that is otherwise ten thousand pixels of one colour.
        if ($home['feature_image']) {
            davidson_figure($home['feature_image'], 'davidson-hero', ['fetchpriority' => 'high', 'loading' => false]);
        }
        ?>

        <?php if ($has_judges) : ?>
            <div class="columns wrapper large-margin-bottom">
                <div class="is-sticky reveal">
                    <h3 class="txt-large txt-uppercase small-margin-bottom">
                        <?php echo davidson_heading($home['judges_heading'] !== '' ? $home['judges_heading'] : __('Judges', 'davidson')); ?>
                    </h3>
                </div>
                <div>
                    <?php
                    foreach (array_merge($jury, $advisors) as $seat) {
                        davidson_judge_block($seat);
                    }
                    ?>
                </div>
            </div>
        <?php endif; ?>
    </section>
<?php endif; ?>

<?php
// Ordered the way live orders its stories, which is held in menu_order
// because Craft publishes no dates for them. See tools/import-order.php.
// Falling back to the date keeps a story written in WordPress in a sensible
// place: it gets menu_order 0 and so sorts above the imported ones.
$stories = get_posts([
    'post_type'   => 'post',
    'numberposts' => 3,
    'orderby'     => ['menu_order' => 'ASC', 'date' => 'DESC'],
]);
if ($stories) :
    ?>
    <section class="slant slant--stories">
        <div class="columns wrapper large-margin-bottom">
            <div class="is-sticky reveal">
                <h3 class="txt-large txt-uppercase small-margin-bottom">
                    <?php echo davidson_heading($home['stories_heading'] !== '' ? $home['stories_heading'] : __("Latest\nstories", 'davidson')); ?>
                </h3>
                <a class="button" href="<?php echo esc_url(get_permalink(get_option('page_for_posts')) ?: home_url('/stories/')); ?>">
                    <?php esc_html_e('Read more', 'davidson'); ?>
                </a>
            </div>
            <div>
                <?php foreach ($stories as $story) : ?>
                    <?php require get_theme_file_path('template-parts/card-story.php'); ?>
                <?php endforeach; ?>
            </div>
        </div>
    </section>
<?php endif; ?>

<?php if ($home['about_heading'] !== '' || $home['about_paragraphs']) : ?>
    <section class="slant slant--about">
        <?php
        if ($home['about_image']) {
            davidson_figure($home['about_image'], 'davidson-hero', [], $home['about_caption']);
        }
        ?>
        <div class="columns wrapper large-margin-bottom">
            <div class="reveal">
                <?php if ($home['about_heading'] !== '') : ?>
                    <h3 class="txt-large txt-uppercase small-margin-bottom"><?php echo davidson_heading($home['about_heading']); ?></h3>
                <?php endif; ?>
                <?php if ($home['about_button_text'] !== '' && $home['about_button_url'] !== '') : ?>
                    <a class="button" href="<?php echo esc_url($home['about_button_url']); ?>">
                        <?php echo esc_html($home['about_button_text']); ?>
                    </a>
                <?php endif; ?>
            </div>
            <div class="reveal">
                <div class="txt-medium">
                    <?php foreach ($home['about_paragraphs'] as $paragraph) : ?>
                        <p><?php echo wp_kses_post($paragraph); ?></p>
                    <?php endforeach; ?>
                </div>
            </div>
        </div>
    </section>
<?php endif; ?>

<?php get_footer();
