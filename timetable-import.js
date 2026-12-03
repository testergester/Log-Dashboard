(() => {
  const dialog = $("#timetable-import-dialog");
  let generation = 0, slots = [], revision = "", operationId = "", saving = false;
  const status = message => { $("#import-status").textContent = message; };
  function busy(value) {
    for (const id of ["#import-file","#import-text","#import-read","#import-save","#import-history"]) $(id).disabled = value;
  }
  function review() {
    $("#import-inputs").hidden = true;
    $("#import-review").hidden = false;
    $("#import-counts").replaceChildren();
    for (const [label,count] of [["Total",slots.length],...["regular","eca","mc"].map(type =>
      [type === "regular" ? "Regular" : type.toUpperCase(),slots.filter(slot => slot.type === type).length])]) {
      const chip = document.createElement("span");
      chip.className = "count-chip"; chip.textContent = label + " " + count;
      $("#import-counts").append(chip);
    }
    $("#import-rows").replaceChildren();
    slots.forEach((slot,index) => {
      const li = document.createElement("li"), name = document.createElement("strong"), detail = document.createElement("span");
      name.textContent = slot.classGroup;
      detail.textContent = [slot.day,slot.shift,"Period " + slot.periodNumber,slot.timeRange,slot.type.toUpperCase()].join(" · ");
      const button = document.createElement("button");
      button.className = "button button-quiet"; button.type = "button"; button.textContent = "Remove";
      button.setAttribute("aria-label","Remove " + slot.classGroup + " on " + slot.day + " at " + slot.startTime);
      button.onclick = () => { slots.splice(index,1); review(); };
      li.append(name,detail,button); $("#import-rows").append(li);
    });
    $("#import-save").disabled = !slots.length;
  }
  async function read(file) {
    const active = ++generation;
    const current = () => active === generation && dialog.open;
    const progress = message => { if (current()) status(message); };
    busy(true);
    try {
      progress("Reading your timetable…");
      const version = await request("timetableRevision",{token:state.token});
      if (!current()) return;
      revision = version.revision;
      operationId = crypto.randomUUID();
      let text = $("#import-text").value;
      if (file) {
        if (file.size > 25 * 1024 * 1024) throw new Error("Choose a timetable file smaller than 25 MB.");
        const {timetableDocumentText} = await import("./timetable-extract.mjs");
        text = await timetableDocumentText(file,progress);
      }
      if (!current()) return;
      if (!text.trim() || text.length > 38000) throw new Error("Paste readable timetable rows, up to 38,000 characters.");
      let parsed;
      try { parsed = JSON.parse(text); } catch (_) { /* Ordinary timetable text. */ }
      if (!Array.isArray(parsed?.slots)) {
        progress("Finding classes and matching them to weekdays…");
        parsed = await request("extractTimetable",{token:state.token,text});
      }
      if (!current()) return;
      slots = normalizeTimetableSlots(parsed.slots);
      if (!slots.length) throw new Error("No classes could be read. Try a clearer image or paste the timetable rows.");
      const dropped = parsed.slots.length - slots.length;
      busy(false); review();
      status(dropped ? dropped + " blank, invalid or conflicting entries skipped. Check the remaining classes." : "");
    } catch (error) {
      if (current()) { busy(false); status(/fetch|worker|module|recogniz/i.test(error.message) ?
        "The file reader could not open this document. Try again or paste the timetable rows." : error.message); }
    } finally { if (current()) $("#import-file").value = ""; }
  }
  $("#import-timetable").onclick = () => {
    if (!state.token || state.pending || state.savingAll) return;
    saveDraft(); saveChecklistDraft();
    slots = []; revision = ""; status(""); busy(false);
    $("#import-review").hidden = true; $("#import-inputs").hidden = false;
    $("#import-text").value = ""; $("#import-file").value = ""; dialog.showModal();
  };
  $("#import-cancel").onclick = () => { if (!saving) dialog.close(); };
  $("#import-history").onclick = () => { dialog.close(); DashboardRestore.openImports(); };
  dialog.addEventListener("cancel",event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close",() => { generation++; slots = []; });
  $("#import-read").onclick = () => read(null);
  $("#import-file").onchange = event => { if (event.target.files[0]) read(event.target.files[0]); };
  $("#import-save").onclick = async () => {
    if (saving || !slots.length) return;
    saving = true; busy(true); $("#import-cancel").disabled = true; $("#import-rows").inert = true;
    try {
      status("Saving your approved timetable…");
      const data = await request("replaceTimetable",{token:state.token,slots,revision,operationId});
      state.classes = data.classes;
      state.selectedClassId = filteredLessons(state.selectedDate)[0]?.id || "";
      dialog.close(); finishWrite(data.warning || "Timetable saved.");
    } catch (error) { status(error.message); }
    finally { saving = false; busy(false); $("#import-cancel").disabled = false; $("#import-rows").inert = false; }
  };
})();
