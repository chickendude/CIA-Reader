<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
</script>

<Tooltip label="English loan" class="loan-flag">
  <span class="flag">
    <img src="/british-flag.svg" alt="" width="18" height="9" />
  </span>
</Tooltip>

<style>
  .flag {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
  }
  img { border-radius: 1px; }
</style>
