<?php
/**
 * Template Name: Sections
 *
 * A page built from the Davidson Prize patterns.
 *
 * page.php puts the content inside its own two-column section, which is right
 * for a page of straight prose like the privacy policy. A page assembled from
 * patterns brings its own sections, and nesting one inside the other gives the
 * content half of a half and squeezes it into the right-hand edge. This
 * template prints the title and then stands out of the way.
 */

declare(strict_types=1);

get_header();

while (have_posts()) :
    the_post();
    ?>
    <!-- columns--right pushes a lone child to the right-hand edge, which is
         right when prose sits beside the heading and wrong here, where the
         heading is the only thing in the section. -->
    <section class="columns wrapper margin-top margin-bottom">
        <div class="is-sticky reveal">
            <h1 class="txt-large txt-uppercase heading-margin-bottom"><?php the_title(); ?></h1>
        </div>
    </section>

    <?php the_content(); ?>
<?php
endwhile;

get_footer();
