<?php
/**
 * The home page.
 *
 * Every fact about the current prize comes from the prize_year record. The
 * live homepage was still carrying "THE 2021 FINALISTS" in December 2026 and
 * gave the entry deadline as "Thursday 02 March 2026" when the same date reads
 * "Monday 02 March 2026" on /the-prize, which is what happens when the same
 * fact is typed on four pages. Here it is typed once.
 */

declare(strict_types=1);

get_header();

$year = davidson_current_year();
$year_id = $year ? (int) $year->ID : 0;
$label = $year_id ? (string) (get_post_meta($year_id, 'year', true) ?: $year->post_name) : '';
$theme_title = $year_id ? (string) get_post_meta($year_id, 'theme_title', true) : '';
$theme_statement = $year_id ? (string) get_post_meta($year_id, 'theme_statement', true) : '';
$status = $year_id ? (string) get_post_meta($year_id, 'status', true) : '';
$entries_open = $year_id ? (bool) get_post_meta($year_id, 'entries_open', true) : false;
$entry_url = $year_id ? (string) get_post_meta($year_id, 'entry_url', true) : '';
$prize_main = $year_id ? (string) get_post_meta($year_id, 'prize_main', true) : '';
$key_dates = $year_id ? davidson_meta_list($year_id, 'key_dates') : [];
$jury = $year_id ? davidson_meta_list($year_id, 'jury') : [];
?>

<section class="header-intro wrapper">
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

    <div class="txt-medium">
        <?php if ($theme_title !== '') : ?>
            <p class="txt-uppercase">
                <?php echo esc_html($label); ?> Theme: <?php echo esc_html($theme_title); ?>
            </p>
        <?php elseif ($label !== '') : ?>
            <p class="txt-uppercase">The Davidson Prize <?php echo esc_html($label); ?> theme is coming soon.</p>
        <?php endif; ?>

        <?php if ($entries_open && $entry_url !== '') : ?>
            <p><a class="button" href="<?php echo esc_url($entry_url); ?>">Enter the prize</a></p>
        <?php endif; ?>
    </div>
</section>

<?php
// The standing description of the prize, edited on the front page itself.
if (have_posts()) :
    while (have_posts()) :
        the_post();
        if (trim((string) get_the_content()) !== '') :
            ?>
            <section class="intro columns columns--right wrapper">
                <div class="txt-medium body-copy"><?php the_content(); ?></div>
            </section>
        <?php
        endif;
    endwhile;
    wp_reset_postdata();
endif;
?>

<?php if ($theme_statement !== '') : ?>
    <section class="slant slant--awards">
        <div class="columns wrapper large-margin-bottom">
            <h2 class="txt-large txt-uppercase">
                <?php echo esc_html($label); ?> Theme: <?php echo esc_html($theme_title); ?>
            </h2>
            <div class="txt-medium body-copy">
                <p><?php echo esc_html($theme_statement); ?></p>
                <?php if ($prize_main !== '') : ?>
                    <p class="txt-uppercase"><?php echo esc_html($prize_main); ?> prize</p>
                <?php endif; ?>
                <p><a class="button" href="<?php echo esc_url(get_permalink($year_id)); ?>">Read more</a></p>
            </div>
        </div>

        <?php if ($key_dates) : ?>
            <div class="columns wrapper large-margin-bottom">
                <h3 class="txt-medium txt-uppercase">Key dates</h3>
                <dl class="txt-medium key-dates">
                    <?php foreach ($key_dates as $date) : ?>
                        <dt><?php echo esc_html((string) ($date['label'] ?? '')); ?></dt>
                        <dd>
                            <?php
                            $raw = (string) ($date['date'] ?? '');
                            $ts = $raw !== '' ? strtotime($raw) : false;
                            // Formatted from one stored date, so the weekday can
                            // never disagree with the date as it does on the live
                            // site.
                            echo esc_html($ts ? wp_date('l j F Y', $ts) : $raw);
                            ?>
                        </dd>
                    <?php endforeach; ?>
                </dl>
            </div>
        <?php endif; ?>
    </section>
<?php endif; ?>

<?php
// The current year's results, read from the award taxonomy rather than typed.
$shortlist = $year_id ? get_posts([
    'post_type'   => 'project',
    'numberposts' => 4,
    'meta_query'  => [['key' => 'project_year', 'value' => $label]],
    'tax_query'   => [[
        'taxonomy' => 'award',
        'field'    => 'slug',
        'terms'    => ['winner', 'peoples-choice', 'finalist'],
    ]],
]) : [];

if ($shortlist) :
    ?>
    <section class="slant slant--awards">
        <div class="columns wrapper large-margin-bottom">
            <h2 class="txt-large txt-uppercase">The <?php echo esc_html($label); ?> results</h2>
            <p class="txt-medium">
                <a class="button" href="<?php echo esc_url(get_permalink($year_id)); ?>">See all <?php echo esc_html($label); ?> results</a>
            </p>
        </div>
        <section class="posts wrapper">
            <?php
            foreach ($shortlist as $project) {
                $GLOBALS['post'] = $project;
                setup_postdata($GLOBALS['post']);
                get_template_part('template-parts/card-project');
            }
            wp_reset_postdata();
            ?>
        </section>
    </section>
<?php endif; ?>

<?php if ($jury) : ?>
    <section class="slant slant--awards">
        <div class="columns wrapper large-margin-bottom">
            <h2 class="txt-large txt-uppercase">Judges</h2>
        </div>
        <section class="judges wrapper">
            <?php foreach ($jury as $seat) :
                $judge = get_post((int) ($seat['judge_id'] ?? 0));
                if (!$judge) {
                    continue;
                }
                ?>
                <article class="judge">
                    <?php if (has_post_thumbnail($judge)) : ?>
                        <figure class="judge__image">
                            <?php
                            echo get_the_post_thumbnail($judge, 'medium', [
                                'alt'     => davidson_alt((int) get_post_thumbnail_id($judge)),
                                'loading' => 'lazy',
                            ]);
                            ?>
                        </figure>
                    <?php endif; ?>
                    <h3 class="judge__name txt-medium txt-uppercase">
                        <?php echo esc_html($judge->post_title); ?><?php echo !empty($seat['is_chair']) ? ' (Chair)' : ''; ?>
                    </h3>
                    <?php if (!empty($seat['role']) || !empty($seat['organisation'])) : ?>
                        <p class="judge__role txt-small">
                            <?php echo esc_html(implode(', ', array_filter([
                                (string) ($seat['role'] ?? ''),
                                (string) ($seat['organisation'] ?? ''),
                            ]))); ?>
                        </p>
                    <?php endif; ?>
                </article>
            <?php endforeach; ?>
        </section>
    </section>
<?php endif; ?>

<?php
$stories = get_posts(['post_type' => 'post', 'numberposts' => 3]);
if ($stories) :
    ?>
    <section class="slant slant--stories">
        <div class="columns wrapper large-margin-bottom">
            <h2 class="txt-large txt-uppercase">Latest stories</h2>
            <p class="txt-medium">
                <a class="button" href="<?php echo esc_url(get_permalink(get_option('page_for_posts')) ?: home_url('/stories/')); ?>">Read more</a>
            </p>
        </div>
        <section class="posts wrapper">
            <?php foreach ($stories as $story) : ?>
                <article class="post-item">
                    <a class="post-item__link" href="<?php echo esc_url(get_permalink($story)); ?>">
                        <?php if (has_post_thumbnail($story)) : ?>
                            <figure class="post-item__image">
                                <?php
                                echo get_the_post_thumbnail($story, 'large', [
                                    'alt'     => davidson_alt((int) get_post_thumbnail_id($story)),
                                    'loading' => 'lazy',
                                ]);
                                ?>
                            </figure>
                        <?php endif; ?>
                        <h3 class="post-item__title txt-medium txt-uppercase"><?php echo esc_html($story->post_title); ?></h3>
                        <p class="post-item__date txt-small"><?php echo esc_html(get_the_date('j F Y', $story)); ?></p>
                    </a>
                </article>
            <?php endforeach; ?>
        </section>
    </section>
<?php endif; ?>

<?php get_footer();
