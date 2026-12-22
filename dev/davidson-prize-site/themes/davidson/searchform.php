<?php declare(strict_types=1); ?>
<form class="form" role="search" method="get" action="<?php echo esc_url(home_url('/')); ?>">
    <label class="screen-reader-text" for="s">Search</label>
    <input class="form__input" id="s" type="search" name="s" value="<?php echo esc_attr(get_search_query()); ?>" placeholder="Search">
    <button class="button" type="submit">Search</button>
</form>
