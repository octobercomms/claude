<?php
/**
 * Fallback template, and the stories index.
 */

declare(strict_types=1);

get_header();
?>

<section class="columns columns--right wrapper margin-bottom">
    <h1 class="txt-large txt-uppercase">
        <?php
        if (is_home()) {
            echo 'Stories';
        } elseif (is_search()) {
            printf('Results for %s', esc_html(get_search_query()));
        } elseif (is_archive()) {
            echo esc_html(get_the_archive_title());
        } else {
            echo esc_html(get_bloginfo('name'));
        }
        ?>
    </h1>
</section>

<?php if (have_posts()) : ?>
    <section class="posts wrapper margin-bottom">
        <?php while (have_posts()) : the_post(); ?>
            <article <?php post_class('post-item'); ?>>
                <a class="post-item__link" href="<?php the_permalink(); ?>">
                    <?php if (has_post_thumbnail()) : ?>
                        <figure class="post-item__image">
                            <?php
                            the_post_thumbnail('large', [
                                'alt'     => davidson_alt((int) get_post_thumbnail_id()),
                                'loading' => 'lazy',
                            ]);
                            ?>
                        </figure>
                    <?php endif; ?>
                    <h2 class="post-item__title txt-medium txt-uppercase"><?php the_title(); ?></h2>
                    <p class="post-item__date txt-small"><?php echo esc_html(get_the_date('j F Y')); ?></p>
                    <?php if (has_excerpt()) : ?>
                        <p class="post-item__excerpt txt-small"><?php echo esc_html(get_the_excerpt()); ?></p>
                    <?php endif; ?>
                </a>
            </article>
        <?php endwhile; ?>
    </section>

    <nav class="pagination wrapper margin-bottom" aria-label="Stories">
        <?php
        // The live /stories page is one 20,798 px column of all 34 posts with
        // no pagination at all.
        echo wp_kses_post((string) paginate_links([
            'prev_text' => 'Previous',
            'next_text' => 'Next',
        ]));
        ?>
    </nav>
<?php else : ?>
    <section class="wrapper margin-bottom">
        <p class="txt-medium">Nothing found.</p>
        <?php get_search_form(); ?>
    </section>
<?php endif; ?>

<?php get_footer();
