<?php
/**
 * A prize year: the results for one year.
 *
 * Every fact here is read from the year record, which is the point of the
 * rebuild. On the Craft site the theme line, the jury, the prize values and
 * the deadline are typed again on each page that mentions them, so a fact
 * changes in one place and goes stale in three.
 */

declare(strict_types=1);

get_header();

while (have_posts()) :
    the_post();

    $id = (int) get_the_ID();
    $year = (string) (get_post_meta($id, 'year', true) ?: get_post_field('post_name', $id));
    $theme_title = (string) get_post_meta($id, 'theme_title', true);
    $theme_statement = (string) get_post_meta($id, 'theme_statement', true);
    $jury = davidson_meta_list($id, 'jury');
    $advisors = davidson_meta_list($id, 'expert_advisors');
    ?>

    <section class="columns columns--right wrapper margin-bottom">
        <h1 class="txt-large txt-uppercase"><?php echo esc_html($year); ?> Results</h1>
        <?php if ($theme_title !== '') : ?>
            <div class="txt-medium">
                <p class="txt-uppercase"><?php echo esc_html($year); ?> Theme: <?php echo esc_html($theme_title); ?></p>
                <?php if ($theme_statement !== '') : ?>
                    <p><?php echo esc_html($theme_statement); ?></p>
                <?php endif; ?>
            </div>
        <?php endif; ?>
    </section>

    <?php
    // The sections run from most to least distinguished, the order the live
    // year pages use.
    foreach (DAVIDSON_AWARDS as $slug => $label) :
        $projects = get_posts([
            'post_type'   => 'project',
            'numberposts' => -1,
            'orderby'     => 'title',
            'order'       => 'ASC',
            'meta_query'  => [[
                'key'   => 'project_year',
                'value' => $year,
            ]],
            'tax_query'   => [[
                'taxonomy' => 'award',
                'field'    => 'slug',
                'terms'    => $slug,
            ]],
        ]);

        if (!$projects) {
            continue;
        }
        ?>
        <section class="columns columns--right wrapper margin-bottom">
            <h2 class="txt-large txt-uppercase"><?php echo esc_html($label); ?></h2>
        </section>
        <section class="posts wrapper margin-bottom">
            <?php
            foreach ($projects as $project) {
                $GLOBALS['post'] = $project;
                setup_postdata($GLOBALS['post']);
                get_template_part('template-parts/card-project');
            }
            wp_reset_postdata();
            ?>
        </section>
    <?php endforeach; ?>

    <?php if ($jury) : ?>
        <section class="columns columns--left wrapper margin-bottom">
            <h2 class="txt-large txt-uppercase">Judges</h2>
        </section>
        <section class="judges wrapper margin-bottom">
            <?php
            foreach ($jury as $seat) :
                $judge = get_post((int) ($seat['judge_id'] ?? 0));
                if (!$judge) {
                    continue;
                }
                ?>
                <?php
                // The stylesheet's judge grid is written against the live
                // site's own class names, under body.results. Inventing
                // names here left every judge in one narrow column with the
                // page's whole right half empty, so these match the source.
                ?>
                <div class="entry__judge">
                    <div class="entry__judge-info txt-medium">
                        <span class="entry__judge-name">
                            <?php echo esc_html($judge->post_title); ?><?php
                            // The Chair flag sits on the seat, not the
                            // person: a judge chairs one year and sits on
                            // the panel another.
                            echo !empty($seat['is_chair']) ? ' (Chair)' : '';
                            ?>
                        </span>
                        <?php if (!empty($seat['role'])) : ?>
                            <span class="entry__judge-role"><?php echo esc_html((string) $seat['role']); ?></span>
                        <?php endif; ?>
                        <?php if (!empty($seat['organisation'])) : ?>
                            <span class="entry__judge-company">
                                <?php if (!empty($seat['url'])) : ?>
                                    <a href="<?php echo esc_url((string) $seat['url']); ?>"><?php echo esc_html((string) $seat['organisation']); ?></a>
                                <?php else : ?>
                                    <?php echo esc_html((string) $seat['organisation']); ?>
                                <?php endif; ?>
                            </span>
                        <?php endif; ?>
                    </div>
                    <?php
                    if (has_post_thumbnail($judge)) {
                        echo get_the_post_thumbnail($judge, 'medium', [
                            'alt'     => davidson_alt((int) get_post_thumbnail_id($judge)),
                            'loading' => 'lazy',
                        ]);
                    }
                    ?>
                </div>
            <?php endforeach; ?>
        </section>
    <?php endif; ?>

    <?php if ($advisors) : ?>
        <section class="columns columns--left wrapper margin-bottom">
            <h2 class="txt-medium txt-uppercase">Expert advisors to the jury</h2>
            <ul class="txt-medium">
                <?php foreach ($advisors as $advisor) :
                    $person = get_post((int) ($advisor['judge_id'] ?? 0));
                    if (!$person) {
                        continue;
                    }
                    ?>
                    <li><?php echo esc_html($person->post_title); ?><?php
                        echo !empty($advisor['role']) ? ', ' . esc_html((string) $advisor['role']) : '';
                    ?></li>
                <?php endforeach; ?>
            </ul>
        </section>
    <?php endif; ?>

<?php
endwhile;

get_footer();
