<?php
/**
 * A single project.
 *
 * Mirrors the live page: breadcrumb back to the year, a full-bleed hero, the
 * title and studio with the body beside it, then the remaining images and the
 * film. The team credits and judge quotes come from meta rather than being
 * typed into the body, so they can be listed and searched.
 */

declare(strict_types=1);

get_header();

while (have_posts()) :
    the_post();

    $id = (int) get_the_ID();
    $project_year = (string) get_post_meta($id, 'project_year', true);
    $studio = (string) get_post_meta($id, 'studio', true);
    $film = (string) get_post_meta($id, 'film_url', true);
    $credits = davidson_meta_list($id, 'team_credits');
    $quotes = davidson_meta_list($id, 'judge_quotes');
    $gallery = get_attached_media('image', $id);
    ?>

    <section class="columns columns--right wrapper small-margin-bottom">
        <div class="breadcrumb txt-medium t-uppercase">
            <?php if ($project_year !== '') : ?>
                <a class="breadcrumb" href="<?php echo esc_url(home_url('/results/' . $project_year . '/')); ?>">
                    Back to results <?php echo esc_html($project_year); ?>
                </a>
            <?php endif; ?>
        </div>
    </section>

    <?php if (has_post_thumbnail()) : ?>
        <figure class="fullscreen-image wrapper block-margin-bottom reveal">
            <picture class="img-wrapper">
                <?php
                the_post_thumbnail('full', [
                    'alt'      => davidson_alt((int) get_post_thumbnail_id()),
                    'fetchpriority' => 'high',
                ]);
                ?>
            </picture>
            <?php if (($caption = get_the_post_thumbnail_caption()) !== '') : ?>
                <figcaption class="caption txt-small"><?php echo esc_html($caption); ?></figcaption>
            <?php endif; ?>
        </figure>
    <?php endif; ?>

    <section class="columns wrapper margin-bottom margin-top">
        <div class="is-sticky reveal">
            <h1 class="txt-large txt-uppercase heading-margin-bottom"><?php the_title(); ?></h1>
            <?php if ($studio !== '') : ?>
                <div class="txt-medium txt-uppercase"><?php echo esc_html($studio); ?></div>
            <?php endif; ?>
        </div>

        <div class="txt-medium large-margin-bottom body-copy reveal">
            <?php the_content(); ?>

            <?php if ($credits) : ?>
                <h2 class="txt-medium txt-uppercase">Team</h2>
                <ul class="credits">
                    <?php foreach ($credits as $person) : ?>
                        <li class="credits__person">
                            <span class="credits__name"><?php echo esc_html((string) ($person['name'] ?? '')); ?></span>
                            <?php if (!empty($person['role'])) : ?>
                                <span class="credits__role"><?php echo esc_html((string) $person['role']); ?></span>
                            <?php endif; ?>
                            <?php if (!empty($person['practice'])) : ?>
                                <span class="credits__practice"><?php echo esc_html((string) $person['practice']); ?></span>
                            <?php endif; ?>
                        </li>
                    <?php endforeach; ?>
                </ul>
            <?php endif; ?>

            <?php if ($quotes) : ?>
                <h2 class="txt-medium txt-uppercase">The judges said</h2>
                <?php foreach ($quotes as $quote) : ?>
                    <blockquote class="judge-quote">
                        <p><?php echo esc_html((string) ($quote['quote'] ?? '')); ?></p>
                        <cite><?php echo esc_html((string) ($quote['judge'] ?? '')); ?></cite>
                    </blockquote>
                <?php endforeach; ?>
            <?php endif; ?>
        </div>
    </section>

    <?php
    $thumb_id = (int) get_post_thumbnail_id();
    foreach ($gallery as $image) :
        if ((int) $image->ID === $thumb_id) {
            continue;
        }
        ?>
        <figure class="fullscreen-image wrapper block-margin-bottom reveal">
            <picture class="img-wrapper">
                <?php
                echo wp_get_attachment_image((int) $image->ID, 'full', false, [
                    'alt'     => davidson_alt((int) $image->ID),
                    'loading' => 'lazy',
                ]);
                ?>
            </picture>
            <?php if (($caption = wp_get_attachment_caption((int) $image->ID)) !== '' && $caption !== false) : ?>
                <figcaption class="caption txt-small"><?php echo esc_html($caption); ?></figcaption>
            <?php endif; ?>
        </figure>
    <?php endforeach; ?>

    <?php if ($film !== '') : ?>
        <section class="iframe-wrapper margin-bottom reveal">
            <iframe class="wrapper"
                    src="<?php echo esc_url($film); ?>"
                    title="<?php echo esc_attr(get_the_title() . ' film'); ?>"
                    loading="lazy"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowfullscreen></iframe>
        </section>
    <?php endif; ?>

<?php
endwhile;

get_footer();
