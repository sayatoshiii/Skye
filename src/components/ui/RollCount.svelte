<script lang="ts">
  import { roll } from "../../scripts/misc/haze";

  let { value, text = String(value) }: { value: number; text?: string } = $props();

  let previous = $state(value);
  let rising = $state(true);

  $effect.pre(() => {
    value !== previous && ((rising = value > previous), (previous = value));
  });
</script>

<span class="roll-slot count">
  {#key text}<span in:roll={{ y: rising ? 10 : -10 }} out:roll={{ y: rising ? -10 : 10 }}>{text}</span>{/key}
</span>

<style>
  .count {
    display: inline-grid;
    justify-items: center;
    vertical-align: bottom;
  }
</style>
