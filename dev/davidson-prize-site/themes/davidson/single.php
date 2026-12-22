<?php
/**
 * A single story.
 */

declare(strict_types=1);

get_header();

while (have_posts()) :
    the_post();
    ?>
    <section class="columns columns--right wrapper small-margin-bottom">
        <div class="breadcrumb txt-medium t-uppercase">
            <a class="breadcrumb" href="<?php echo esc_url(get_permalink(get_option('page_for_posts')) ?: home_url('/stories/')); ?>">
                Back to stories
            </a>
        </div>
    </section>

    <?php if (has_post_thumbnail()) : ?>
        <figure class="fullscreen-image wrapper block-margin-bottom reveal">
            <picture class="img-wrapper">
                <?php the_post_thumbnail('full', ['alt' => davidson_alt((int) get_post_thumbnail_id())]); ?>
            </picture>
        </figure>
    <?php endif; ?>

    <section class="columns wrapper margin-bottom margin-top">
        <div class="is-sticky reveal">
            <h1 class="txt-large txt-uppercase heading-margin-bottom"><?php the_title(); ?></h1>
            <p class="txt-small"><?php echo esc_html(get_the_date('j F Y')); ?></p>
        </div>
        <div class="txt-medium large-margin-bottom body-copy reveal">
            <?php the_content(); ?>
        </div>
    </section>
<?php
endwhile;

get_footer();
